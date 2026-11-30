import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import type { ScopedThreadRef, ServerProvider } from "@t3tools/contracts";
import {
  BookOpenIcon,
  CheckCircle2Icon,
  LayersIcon,
  Loader2Icon,
  SparklesIcon,
  XIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo } from "react";

import {
  compactSessionToKnowledgeBase,
  evaluateSessionCompactionAdvice,
  extractCompactableMessages,
  fetchThreadKnowledgeBase,
  formatKnowledgeIndexWithStats,
  SESSION_KB_CATEGORY_LABELS,
  type MountedKnowledgeRef,
  type SessionCompactionAdvice,
  type SessionKnowledgeBase,
} from "../../lib/sessionCompaction";
import type { SessionBriefProjection } from "../../lib/sessionBrief";
import {
  summarizeSessionTokenUsage,
  type SessionTokenUsageProjection,
} from "../../lib/sessionTokenUsage";
import { useSessionAnnotationsStore } from "../../sessionAnnotationsStore";
import { useSessionBriefStore } from "../../sessionBriefStore";
import { useSessionKnowledgeStore } from "../../sessionKnowledgeStore";
import { useSessionRelationsStore } from "../../sessionRelationsStore";
import { Button } from "../ui/button";
import { stackedThreadToast, toastManager } from "../ui/toast";
import type { ComposerBannerStackItem } from "./ComposerBannerStack";
import { armFreshSession, disarmFreshSession } from "./freshSessionArms";

export type SessionKnowledgeProjection = SessionBriefProjection & SessionTokenUsageProjection;

const hydratedThreadIds = new Set<string>();

export function useSessionKnowledgeCompactionController(input: {
  readonly threadRef: ScopedThreadRef | null;
  readonly threadTitle: string | undefined;
  readonly workspaceRoot: string | null | undefined;
  readonly projection: SessionKnowledgeProjection | null | undefined;
  readonly providers: readonly ServerProvider[];
  readonly contextWindow: ContextWindowSnapshot | null | undefined;
  readonly lastActivityAt: string | null | undefined;
  readonly freshSessionAvailable: boolean;
  readonly isWorking: boolean;
}) {
  const threadId = input.threadRef?.threadId ?? null;
  const threadKey = input.threadRef ? scopedThreadKey(input.threadRef) : "";

  const kb = useSessionKnowledgeStore((state) =>
    threadId ? (state.kbByThreadId[threadId] ?? null) : null,
  );
  const compactionState = useSessionKnowledgeStore((state) =>
    threadKey ? (state.compactionStateByThreadKey[threadKey] ?? null) : null,
  );
  const mountedRefs = useSessionKnowledgeStore((state) =>
    threadKey ? (state.mountedRefsByThreadKey[threadKey] ?? EMPTY_MOUNTED_REFS) : EMPTY_MOUNTED_REFS,
  );
  const compacting = useSessionKnowledgeStore((state) =>
    threadKey ? (state.compactingByThreadKey[threadKey] ?? null) : null,
  );
  const thresholds = useSessionKnowledgeStore((state) => state.thresholds);
  const selectedModel = useSessionKnowledgeStore((state) => state.selectedModel);
  const setKnowledgeBase = useSessionKnowledgeStore((state) => state.setKnowledgeBase);
  const markCompactionComplete = useSessionKnowledgeStore((state) => state.markCompactionComplete);
  const clearPendingIndexBootstrap = useSessionKnowledgeStore(
    (state) => state.clearPendingIndexBootstrap,
  );
  const snoozeWarning = useSessionKnowledgeStore((state) => state.snoozeWarning);
  const unmountEntry = useSessionKnowledgeStore((state) => state.unmountEntry);
  const clearMountedEntries = useSessionKnowledgeStore((state) => state.clearMountedEntries);
  const setCompacting = useSessionKnowledgeStore((state) => state.setCompacting);

  const ollamaUrl = useSessionBriefStore((state) => state.ollamaUrl);
  const annotation = useSessionAnnotationsStore((state) =>
    threadKey ? (state.byThreadKey[threadKey] ?? null) : null,
  );
  const forkReason = useSessionRelationsStore((state) =>
    threadKey ? (state.forkReasonByThreadKey[threadKey] ?? null) : null,
  );

  // Hydrate persisted KB from server once per thread so restarts retain all KBs.
  useEffect(() => {
    if (!threadId || hydratedThreadIds.has(threadId)) return;
    hydratedThreadIds.add(threadId);
    let active = true;
    void fetchThreadKnowledgeBase(threadId)
      .then((loaded) => {
        if (active && loaded) {
          setKnowledgeBase(loaded);
        }
      })
      .catch(() => {
        hydratedThreadIds.delete(threadId);
      });
    return () => {
      active = false;
    };
  }, [setKnowledgeBase, threadId]);

  const tokenSummary = useMemo(
    () => summarizeSessionTokenUsage(input.projection, input.providers),
    [input.projection, input.providers],
  );

  const visibleMessages = useMemo(
    () => extractCompactableMessages(input.projection),
    [input.projection],
  );

  const estimatedCharsSinceCompact = useMemo(() => {
    const startIdx = compactionState?.lastCompactedMessageCount ?? 0;
    const slice = visibleMessages.slice(startIdx);
    let total = 0;
    for (const msg of slice) total += msg.text.length;
    return total;
  }, [compactionState?.lastCompactedMessageCount, visibleMessages]);

  const activeDriver = useMemo(() => {
    const providerId = input.projection?.thread.modelSelection.instanceId;
    if (providerId) {
      const matched = input.providers.find((provider) => provider.instanceId === providerId);
      if (matched) return matched.driver;
    }
    return input.projection?.providerThreads[input.projection.providerThreads.length - 1]?.driver ?? null;
  }, [input.projection, input.providers]);

  const advice = useMemo<SessionCompactionAdvice>(
    () =>
      evaluateSessionCompactionAdvice({
        contextWindow: input.contextWindow,
        tokenSummary,
        visibleMessageCount: visibleMessages.length,
        driver: activeDriver,
        estimatedCharsSinceCompact,
        lastActivityAt: input.lastActivityAt,
        compactionState,
        thresholds,
      }),
    [
      activeDriver,
      compactionState,
      estimatedCharsSinceCompact,
      input.contextWindow,
      input.lastActivityAt,
      thresholds,
      tokenSummary,
      visibleMessages.length,
    ],
  );

  const runOneClickCompact = useCallback(
    async (options?: { readonly incremental?: boolean; readonly model?: string }) => {
      if (!threadId || !threadKey || !input.projection) return;
      if (visibleMessages.length === 0) {
        toastManager.add(
          stackedThreadToast({
            type: "warning",
            title: "暂无可压缩的历史对话",
          }),
        );
        return;
      }
      if (compacting !== null) return;

      const targetModel = options?.model ?? selectedModel;
      setCompacting(threadKey, {
        startedAt: Date.now(),
        model: targetModel === "auto" ? null : targetModel,
      });

      try {
        const incrementalFromIndex =
          options?.incremental && kb && kb.lastCompactedMessageCount > 0
            ? kb.lastCompactedMessageCount
            : undefined;

        const { knowledgeBase, run } = await compactSessionToKnowledgeBase({
          threadId,
          threadTitle: input.threadTitle?.trim() || input.projection.thread.title || "未命名会话",
          workspaceRoot: input.workspaceRoot ?? null,
          projection: input.projection,
          annotation,
          forkReason,
          ollamaUrl,
          model: targetModel,
          usedTokensBefore: advice.activeUsedTokens,
          callCount: tokenSummary.totals.callCount,
          incrementalFromIndex,
        });

        markCompactionComplete({
          threadKey,
          kb: knowledgeBase,
          visibleMessageCount: visibleMessages.length,
          callCount: tokenSummary.totals.callCount,
          usedTokensBefore: advice.activeUsedTokens,
          armBootstrap: input.freshSessionAvailable,
        });

        if (input.freshSessionAvailable) {
          armFreshSession(threadKey);
        }

        const modelDesc =
          run.source === "ollama" && run.model ? `小模型 ${run.model}` : "本地规则降级提取";
        const idxStats = formatKnowledgeIndexWithStats(knowledgeBase, {
          maxIndexTokens: advice.economics.targetIndexBudgetTokens,
        });
        const newBaseK = Math.round(
          (advice.economics.systemFloorTokens + idxStats.estimatedTokens) / 1_000,
        );
        const ratioDesc =
          advice.activeUsedTokens > 0
            ? `（索引 ${idxStats.estimatedTokens} tokens，含系统底噪 ~${newBaseK}K ≈ 1/${Math.max(1, Math.round((advice.activeUsedTokens / (advice.economics.systemFloorTokens + idxStats.estimatedTokens)) * 10) / 10)}）`
            : `（索引仅 ${idxStats.estimatedTokens} tokens）`;
        toastManager.add(
          stackedThreadToast({
            type: "success",
            title: `已压缩为知识库（共 ${knowledgeBase.entries.length} 条卡片）`,
            description: run.fallbackReason
              ? `${run.fallbackReason}。${ratioDesc}`
              : `由 ${modelDesc} 归类${ratioDesc}。下条消息将开启全新轻量上下文并仅附带极简目录索引，按需读取细节。`,
            timeout: 7_000,
          }),
        );
      } catch (error) {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: "知识库压缩失败",
            description: error instanceof Error ? error.message : String(error),
          }),
        );
      } finally {
        setCompacting(threadKey, null);
      }
    },
    [
      advice.activeUsedTokens,
      annotation,
      compacting,
      forkReason,
      input.freshSessionAvailable,
      input.projection,
      input.threadTitle,
      input.workspaceRoot,
      kb,
      markCompactionComplete,
      ollamaUrl,
      selectedModel,
      setCompacting,
      threadId,
      threadKey,
      tokenSummary.totals.callCount,
      visibleMessages.length,
    ],
  );

  const handleSnooze = useCallback(() => {
    if (!threadKey) return;
    snoozeWarning(threadKey, advice.activeUsedTokens, advice.messagesSinceCompact);
  }, [advice.activeUsedTokens, advice.messagesSinceCompact, snoozeWarning, threadKey]);

  const handleCancelBootstrap = useCallback(() => {
    if (!threadKey) return;
    disarmFreshSession(threadKey);
    clearPendingIndexBootstrap(threadKey);
  }, [clearPendingIndexBootstrap, threadKey]);

  return {
    kb,
    compactionState,
    mountedRefs,
    compacting,
    advice,
    tokenSummary,
    visibleMessageCount: visibleMessages.length,
    runOneClickCompact,
    handleSnooze,
    handleCancelBootstrap,
    unmountEntry: useCallback(
      (sourceThreadId: string, entryId: string) => {
        if (!threadKey) return;
        unmountEntry(threadKey, sourceThreadId, entryId);
      },
      [threadKey, unmountEntry],
    ),
    clearMountedEntries: useCallback(() => {
      if (!threadKey) return;
      clearMountedEntries(threadKey);
    }, [clearMountedEntries, threadKey]),
  };
}

const EMPTY_MOUNTED_REFS: ReadonlyArray<MountedKnowledgeRef> = [];

export function sessionCompactionWarningBannerItem(input: {
  readonly advice: SessionCompactionAdvice;
  readonly isCompacting: boolean;
  readonly compactingModel: string | null;
  readonly disabled: boolean;
  readonly existingKbEntryCount: number;
  readonly onOneClickCompact: () => void;
  readonly onOpenKnowledgePanel?: (() => void) | undefined;
  readonly onSnooze: () => void;
}): ComposerBannerStackItem {
  const isCritical = input.advice.level === "critical";
  return {
    id: "session-kb-compaction-warning",
    variant: isCritical ? "error" : "warning",
    icon: input.isCompacting ? <Loader2Icon className="animate-spin" /> : <SparklesIcon />,
    title: input.isCompacting
      ? `正在使用本地小模型${input.compactingModel ? ` (${input.compactingModel})` : ""} 归类总结历史对话为知识库…`
      : input.advice.headline,
    description: input.isCompacting
      ? "正在按主题打散为分类知识卡片并落盘，完成后将自动准备轻量新上下文。"
      : input.advice.detail,
    actions: (
      <div className="flex items-center gap-1.5">
        {input.existingKbEntryCount > 0 && input.onOpenKnowledgePanel ? (
          <Button
            size="xs"
            variant="ghost"
            disabled={input.isCompacting}
            onClick={input.onOpenKnowledgePanel}
          >
            <BookOpenIcon className="size-3" />
            知识库 ({input.existingKbEntryCount})
          </Button>
        ) : null}
        <Button
          size="xs"
          variant={isCritical ? "destructive" : "default"}
          disabled={input.disabled || input.isCompacting}
          onClick={input.onOneClickCompact}
        >
          {input.isCompacting ? (
            <>
              <Loader2Icon className="size-3 animate-spin" />
              压缩归类中…
            </>
          ) : (
            <>
              <SparklesIcon className="size-3" />
              一键压缩为知识库
            </>
          )}
        </Button>
      </div>
    ),
    dismissLabel: "稍后提醒（上下文再增 50K 后重提）",
    ...(input.isCompacting ? {} : { onDismiss: input.onSnooze }),
  };
}

export function knowledgeCompactionReadyBannerItem(input: {
  readonly kb: SessionKnowledgeBase;
  readonly onOpenKnowledgePanel?: (() => void) | undefined;
  readonly onCancel: () => void;
}): ComposerBannerStackItem {
  const indexStats = formatKnowledgeIndexWithStats(input.kb);
  return {
    id: "session-kb-compaction-ready",
    variant: "info",
    icon: <CheckCircle2Icon />,
    title: `已压缩为知识库（${input.kb.entries.length} 条卡片 · 目录索引仅 ~${indexStats.estimatedTokens} tokens），下条消息将开启轻量新上下文`,
    description:
      "发送下条消息时仅附带极简目录索引（硬控 ≤1.2K），Agent 需要细节时按需读取卡片文件；也可在右侧勾选条目精准挂载。",
    ...(input.onOpenKnowledgePanel
      ? {
          actions: (
            <Button size="xs" variant="outline" onClick={input.onOpenKnowledgePanel}>
              <BookOpenIcon className="size-3" />
              浏览 / 按需勾选
            </Button>
          ),
        }
      : {}),
    dismissLabel: "取消重置，保留原长上下文",
    onDismiss: input.onCancel,
  };
}

export function mountedKnowledgeBannerItem(input: {
  readonly refs: ReadonlyArray<MountedKnowledgeRef>;
  readonly onRemove: (threadId: string, entryId: string) => void;
  readonly onClearAll: () => void;
}): ComposerBannerStackItem {
  return {
    id: "session-kb-mounted-refs",
    variant: "info",
    icon: <LayersIcon />,
    title: `已按需挂载 ${input.refs.length} 条知识卡片（随下条消息注入后自动释放）`,
    children: (
      <div className="mt-1 flex flex-wrap items-center gap-1.5">
        {input.refs.map((ref) => (
          <span
            key={`${ref.threadId}:${ref.entry.id}`}
            className="inline-flex max-w-[240px] items-center gap-1 rounded-md border border-border/80 bg-background/80 px-1.5 py-0.5 text-[11px] text-foreground"
            title={`${ref.threadTitle} · ${ref.entry.summary}`}
          >
            <span className="shrink-0 text-[10px] text-muted-foreground">
              [{SESSION_KB_CATEGORY_LABELS[ref.entry.category]}]
            </span>
            <span className="truncate">{ref.entry.title}</span>
            <button
              type="button"
              onClick={() => input.onRemove(ref.threadId, ref.entry.id)}
              className="ml-0.5 rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
              aria-label={`移除 ${ref.entry.title}`}
            >
              <XIcon className="size-3" />
            </button>
          </span>
        ))}
      </div>
    ),
    actions: (
      <Button size="xs" variant="ghost" onClick={input.onClearAll}>
        清空
      </Button>
    ),
  };
}
