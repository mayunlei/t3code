import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { OrchestrationV2ContextTransfer, ScopedThreadRef } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CopyIcon,
  GitBranchIcon,
  Maximize2Icon,
  RefreshCwIcon,
  SparklesIcon,
  AlertCircleIcon,
  CheckCircle2Icon,
  HelpCircleIcon,
  FileOutputIcon,
  ActivityIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  buildHeuristicSessionBrief,
  buildSessionBriefDigest,
  computeSessionBriefFingerprint,
  fetchLocalBriefModels,
  formatSessionBriefMarkdown,
  generateLocalOllamaBrief,
  type LocalBriefModelsResponse,
  type SessionBriefData,
  type SessionBriefProjection,
} from "../../lib/sessionBrief";
import { buildSessionLineageView } from "../../lib/sessionLineageGraph";
import { cn } from "../../lib/utils";
import { useRightPanelStore } from "../../rightPanelStore";
import { useSessionAnnotationsStore } from "../../sessionAnnotationsStore";
import { useSessionBriefStore } from "../../sessionBriefStore";
import { useSessionRelationsStore } from "../../sessionRelationsStore";
import { useThreadShells } from "../../state/entities";
import { buildThreadRouteParams } from "../../threadRoutes";
import { ThreadDetailsSection } from "./ThreadDetailsSection";

type BriefProjectionWithTransfers = SessionBriefProjection & {
  readonly contextTransfers?: ReadonlyArray<
    Pick<OrchestrationV2ContextTransfer, "sourceThreadId" | "targetThreadId">
  >;
};

// Module-level dedupe cache so banner + right panel share one Ollama model lookup and one in-flight call.
let cachedModelsPromise: Promise<LocalBriefModelsResponse> | null = null;
let cachedModelsResult: LocalBriefModelsResponse | null = null;
let cachedModelsUrl = "";
const inFlightGenerationKeys = new Set<string>();

function loadLocalModelsOnce(
  ollamaUrl: string,
  force = false,
): Promise<LocalBriefModelsResponse> {
  if (!force && cachedModelsPromise && cachedModelsUrl === ollamaUrl) {
    return cachedModelsPromise;
  }
  cachedModelsUrl = ollamaUrl;
  cachedModelsPromise = fetchLocalBriefModels(ollamaUrl)
    .then((result) => {
      cachedModelsResult = result;
      return result;
    })
    .catch((error) => {
      const fallback: LocalBriefModelsResponse = {
        available: false,
        baseUrl: ollamaUrl,
        models: [],
        recommendedModel: null,
        error: error instanceof Error ? error.message : String(error),
      };
      cachedModelsResult = fallback;
      return fallback;
    });
  return cachedModelsPromise;
}

function useSessionBriefController(
  threadRef: ScopedThreadRef,
  projection: BriefProjectionWithTransfers | null | undefined,
) {
  const threadKey = scopedThreadKey(threadRef);
  const annotation = useSessionAnnotationsStore((state) => state.byThreadKey[threadKey] ?? null);
  const forkReason = useSessionRelationsStore(
    (state) => state.forkReasonByThreadKey[threadKey] ?? null,
  );
  const stored = useSessionBriefStore((state) => state.briefsByThreadKey[threadKey] ?? null);
  const selectedModel = useSessionBriefStore((state) => state.selectedModel);
  const autoGenerateWithOllama = useSessionBriefStore((state) => state.autoGenerateWithOllama);
  const ollamaUrl = useSessionBriefStore((state) => state.ollamaUrl);
  const setStoredBrief = useSessionBriefStore((state) => state.setStoredBrief);
  const setSelectedModel = useSessionBriefStore((state) => state.setSelectedModel);
  const setAutoGenerateWithOllama = useSessionBriefStore(
    (state) => state.setAutoGenerateWithOllama,
  );

  const [modelsInfo, setModelsInfo] = useState<LocalBriefModelsResponse | null>(
    () => (cachedModelsUrl === ollamaUrl ? cachedModelsResult : null),
  );
  const [generating, setGenerating] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const autoAttemptedRef = useRef<Set<string>>(new Set());

  const digest = useMemo(
    () => (projection ? buildSessionBriefDigest(projection, annotation, forkReason) : null),
    [projection, annotation, forkReason],
  );
  const fingerprint = useMemo(
    () => computeSessionBriefFingerprint(projection, annotation, forkReason),
    [projection, annotation, forkReason],
  );
  const heuristicBrief = useMemo(
    () => (projection ? buildHeuristicSessionBrief(projection, annotation, forkReason) : null),
    [projection, annotation, forkReason],
  );

  const isStreaming = useMemo(
    () => projection?.messages.some((message) => message.streaming) ?? false,
    [projection],
  );

  useEffect(() => {
    let active = true;
    void loadLocalModelsOnce(ollamaUrl, false).then((result) => {
      if (active) setModelsInfo(result);
    });
    return () => {
      active = false;
    };
  }, [ollamaUrl]);

  const refreshModels = useCallback(() => {
    void loadLocalModelsOnce(ollamaUrl, true).then((result) => {
      setModelsInfo(result);
    });
  }, [ollamaUrl]);

  const runGenerate = useCallback(
    async (explicitModel?: string) => {
      if (!digest || digest.messageCount === 0) return;
      const targetModel = explicitModel ?? selectedModel;
      if (targetModel === "local-only") {
        if (heuristicBrief) {
          setStoredBrief(threadRef, {
            brief: heuristicBrief,
            source: "heuristic",
            model: null,
            fingerprint,
            generatedAt: new Date().toISOString(),
          });
        }
        setErrorMessage(null);
        return;
      }

      const requestKey = `${threadKey}|${fingerprint}|${targetModel}`;
      if (inFlightGenerationKeys.has(requestKey)) return;
      inFlightGenerationKeys.add(requestKey);
      setGenerating(true);
      setErrorMessage(null);
      try {
        const result = await generateLocalOllamaBrief(digest, {
          model: targetModel,
          ollamaUrl,
        });
        setStoredBrief(threadRef, {
          brief: result.brief,
          source: "ollama",
          model: result.model,
          fingerprint,
          generatedAt: result.generatedAt,
        });
      } catch (error) {
        setErrorMessage(error instanceof Error ? error.message : String(error));
      } finally {
        inFlightGenerationKeys.delete(requestKey);
        setGenerating(false);
      }
    },
    [
      digest,
      fingerprint,
      heuristicBrief,
      ollamaUrl,
      selectedModel,
      setStoredBrief,
      threadKey,
      threadRef,
    ],
  );

  // Auto-generate with local Ollama when switching to a thread with history and stale/missing Ollama brief.
  useEffect(() => {
    if (!autoGenerateWithOllama) return;
    if (selectedModel === "local-only") return;
    if (!digest || digest.messageCount === 0) return;
    if (isStreaming) return;
    if (!modelsInfo?.available || !modelsInfo.recommendedModel) return;
    if (stored && stored.source === "ollama" && stored.fingerprint === fingerprint) return;

    const attemptKey = `${threadKey}|${fingerprint}|${selectedModel}`;
    if (autoAttemptedRef.current.has(attemptKey)) return;
    autoAttemptedRef.current.add(attemptKey);
    void runGenerate(selectedModel);
  }, [
    autoGenerateWithOllama,
    digest,
    fingerprint,
    isStreaming,
    modelsInfo,
    runGenerate,
    selectedModel,
    stored,
    threadKey,
  ]);

  const activeBrief: SessionBriefData | null = stored?.brief ?? heuristicBrief;
  const isStale = Boolean(stored && stored.fingerprint !== fingerprint);
  const sourceLabel = stored
    ? stored.source === "ollama"
      ? `Ollama · ${stored.model ?? "本地小模型"}`
      : "本地规则速览"
    : "本地规则即时速览";

  const chatModels = useMemo(
    () => (modelsInfo?.models ?? []).filter((model) => !model.isEmbedding),
    [modelsInfo],
  );

  return {
    digest,
    activeBrief,
    stored,
    isStale,
    sourceLabel,
    generating,
    errorMessage,
    modelsInfo,
    chatModels,
    selectedModel,
    autoGenerateWithOllama,
    setSelectedModel,
    setAutoGenerateWithOllama,
    runGenerate,
    refreshModels,
  };
}

function BriefFieldCard({
  icon,
  label,
  value,
  toneClass,
  highlight = false,
}: {
  readonly icon: React.ReactNode;
  readonly label: string;
  readonly value: string;
  readonly toneClass: string;
  readonly highlight?: boolean;
}) {
  return (
    <div
      className={cn(
        "rounded-lg border px-2.5 py-2 text-xs leading-relaxed",
        highlight
          ? "border-amber-500/45 bg-amber-500/10"
          : "border-border/80 bg-card/70",
      )}
    >
      <div className={cn("mb-1 flex items-center gap-1.5 text-[11px] font-semibold", toneClass)}>
        {icon}
        <span>{label}</span>
      </div>
      <div className="whitespace-pre-wrap break-words text-foreground">{value}</div>
    </div>
  );
}

export function ThreadSessionBriefBody({
  threadRef,
  threadTitle,
  projection,
  mode = "full",
}: {
  readonly threadRef: ScopedThreadRef;
  readonly threadTitle?: string | undefined;
  readonly projection: BriefProjectionWithTransfers | null | undefined;
  readonly mode?: "banner" | "full";
}) {
  const controller = useSessionBriefController(threadRef, projection);
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    if (!controller.activeBrief) return;
    const text = formatSessionBriefMarkdown(controller.activeBrief, {
      threadTitle: threadTitle ?? controller.digest?.threadTitle,
      sourceLabel: controller.sourceLabel,
    });
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(text).then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1600);
      });
    }
  };

  if (!controller.digest || controller.digest.messageCount === 0 || !controller.activeBrief) {
    return (
      <div className="rounded-lg border border-dashed border-border/80 px-3 py-3 text-xs text-muted-foreground">
        当前会话还没有对话记录，开始对话后会自动生成上下文速览（之前状态 / 我的问题 / 产出 / 待我决策）。
      </div>
    );
  }

  const hasPendingDecisions =
    (controller.digest.pendingItems.length > 0) ||
    !/暂无阻塞决策|暂无待决策/.test(controller.activeBrief.decisionsNeeded);

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-[11px]">
          <span className="inline-flex items-center gap-1 rounded-full border border-indigo-500/40 bg-indigo-500/15 px-2 py-0.5 font-medium text-indigo-200 light:text-indigo-700">
            <SparklesIcon className="size-3" aria-hidden />
            {controller.sourceLabel}
          </span>
          {controller.isStale ? (
            <span className="rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-amber-200 light:text-amber-800">
              对话已更新，可刷新
            </span>
          ) : null}
          {controller.generating ? (
            <span className="inline-flex items-center gap-1 text-muted-foreground">
              <RefreshCwIcon className="size-3 animate-spin" aria-hidden />
              本地模型生成中…
            </span>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <select
            aria-label="选择本地 Brief 模型"
            value={controller.selectedModel}
            onChange={(event) => {
              const nextModel = event.target.value;
              controller.setSelectedModel(nextModel);
              void controller.runGenerate(nextModel);
            }}
            className="h-6 max-w-[175px] rounded-md border border-border bg-background px-1.5 text-[11px] text-foreground outline-none focus:border-ring"
          >
            <option value="auto">
              自动小模型
              {controller.modelsInfo?.recommendedModel
                ? ` (${controller.modelsInfo.recommendedModel})`
                : ""}
            </option>
            {controller.chatModels.map((model) => (
              <option key={model.name} value={model.name}>
                Ollama: {model.name}
              </option>
            ))}
            <option value="local-only">仅本地规则（不调模型）</option>
          </select>

          <button
            type="button"
            disabled={controller.generating}
            onClick={() => void controller.runGenerate()}
            className="inline-flex h-6 items-center gap-1 rounded-md border border-border bg-muted/60 px-2 text-[11px] font-medium text-foreground transition hover:bg-accent disabled:opacity-50"
            title="使用当前所选本地模型重新生成 Brief"
          >
            <RefreshCwIcon
              className={cn("size-3", controller.generating && "animate-spin")}
              aria-hidden
            />
            刷新
          </button>

          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex h-6 items-center gap-1 rounded-md border border-border bg-muted/60 px-2 text-[11px] font-medium text-foreground transition hover:bg-accent"
            title="复制为 Markdown"
          >
            {copied ? <CheckIcon className="size-3 text-emerald-400" /> : <CopyIcon className="size-3" />}
            {copied ? "已复制" : "复制"}
          </button>
        </div>
      </div>

      {controller.errorMessage ? (
        <div className="flex items-start justify-between gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200 light:text-amber-800">
          <div className="flex items-start gap-1.5">
            <AlertCircleIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <span>{controller.errorMessage}（已自动回退显示本地规则速览）</span>
          </div>
          <button
            type="button"
            onClick={controller.refreshModels}
            className="shrink-0 underline hover:opacity-80"
          >
            重连 Ollama
          </button>
        </div>
      ) : null}

      <div
        className={cn(
          "grid gap-2",
          mode === "banner" ? "grid-cols-1 md:grid-cols-2" : "grid-cols-1",
        )}
      >
        <BriefFieldCard
          icon={<ActivityIcon className="size-3.5" aria-hidden />}
          label="之前状态"
          value={controller.activeBrief.previousStatus}
          toneClass="text-sky-300 light:text-sky-700"
        />
        <BriefFieldCard
          icon={<HelpCircleIcon className="size-3.5" aria-hidden />}
          label="我的问题"
          value={controller.activeBrief.userQuestion}
          toneClass="text-emerald-300 light:text-emerald-700"
        />
        <BriefFieldCard
          icon={<FileOutputIcon className="size-3.5" aria-hidden />}
          label="已有产出"
          value={controller.activeBrief.outputs}
          toneClass="text-violet-300 light:text-violet-700"
        />
        <BriefFieldCard
          icon={<CheckCircle2Icon className="size-3.5" aria-hidden />}
          label="待我决策"
          value={controller.activeBrief.decisionsNeeded}
          toneClass="text-amber-300 light:text-amber-700"
          highlight={hasPendingDecisions}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11px] text-muted-foreground">
        <label className="inline-flex cursor-pointer items-center gap-1.5 select-none">
          <input
            type="checkbox"
            checked={controller.autoGenerateWithOllama}
            onChange={(event) => controller.setAutoGenerateWithOllama(event.target.checked)}
            className="size-3.5 accent-primary"
          />
          <span>切换会话时自动调用本机 Ollama 更新速览（100% 本地）</span>
        </label>
        {controller.modelsInfo ? (
          <span>
            {controller.modelsInfo.available
              ? `Ollama 已连接 · ${controller.chatModels.length} 个本地模型`
              : "未检测到本机 Ollama (127.0.0.1:11434)"}
          </span>
        ) : null}
      </div>
    </div>
  );
}

export function ThreadSessionBriefBanner({
  threadRef,
  threadTitle,
  projection,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly threadTitle?: string | undefined;
  readonly projection: BriefProjectionWithTransfers | null | undefined;
}) {
  const navigate = useNavigate();
  const threadKey = scopedThreadKey(threadRef);
  const showBannerOnSwitch = useSessionBriefStore((state) => state.showBannerOnSwitch);
  const collapsed = useSessionBriefStore((state) => state.collapsedByThreadKey[threadKey] ?? false);
  const setBannerCollapsed = useSessionBriefStore((state) => state.setBannerCollapsed);

  const allThreads = useThreadShells();
  const manualLinks = useSessionRelationsStore((state) => state.links);
  const forkReasonByThreadKey = useSessionRelationsStore((state) => state.forkReasonByThreadKey);
  const openRightPanel = useRightPanelStore((state) => state.open);

  const controller = useSessionBriefController(threadRef, projection);

  const lineageView = useMemo(() => {
    const envThreads = allThreads.filter(
      (entry) => entry.environmentId === threadRef.environmentId,
    );
    const allByKey = new Map(
      allThreads.map((entry) => [
        scopedThreadKey({ environmentId: entry.environmentId, threadId: entry.id }),
        {
          title: entry.title,
          ref: { environmentId: entry.environmentId, threadId: entry.id },
        },
      ]),
    );
    return buildSessionLineageView({
      currentRef: threadRef,
      currentTitle: threadTitle ?? projection?.thread.title,
      environmentThreads: envThreads,
      allThreadsByKey: allByKey,
      contextTransfers: projection?.contextTransfers,
      manualLinks,
      forkReasonByThreadKey,
    });
  }, [allThreads, forkReasonByThreadKey, manualLinks, projection, threadRef, threadTitle]);

  if (!showBannerOnSwitch) return null;
  if (!controller.digest || controller.digest.messageCount === 0 || !controller.activeBrief) {
    return null;
  }

  const jumpToThread = (target: ScopedThreadRef) => {
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(target),
    });
  };

  return (
    <div
      data-session-brief-banner="true"
      className="border-b border-border/80 bg-card/85 px-3 py-2 sm:px-5"
    >
      <div className="chat-content-lane space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setBannerCollapsed(threadRef, !collapsed)}
            className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs font-medium text-foreground hover:opacity-90"
          >
            {collapsed ? (
              <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground" />
            ) : (
              <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
            )}
            <SparklesIcon className="size-3.5 shrink-0 text-indigo-300 light:text-indigo-600" />
            <span className="shrink-0 font-semibold">会话速览</span>
            <span className="min-w-0 truncate text-muted-foreground">
              · {controller.activeBrief.oneLiner}
            </span>
          </button>

          <div className="flex shrink-0 items-center gap-1.5">
            {lineageView.totalRelatedCount > 0 ? (
              <button
                type="button"
                onClick={() => openRightPanel(threadRef, "notes")}
                className="inline-flex h-6 items-center gap-1 rounded-full border border-violet-500/40 bg-violet-500/15 px-2 text-[11px] font-medium text-violet-200 transition hover:bg-violet-500/25 light:text-violet-700"
                title="在右侧打开完整多会话血缘与关系图"
              >
                <GitBranchIcon className="size-3" aria-hidden />
                <span>关联 {lineageView.totalRelatedCount} 个会话</span>
              </button>
            ) : null}

            {collapsed ? (
              <button
                type="button"
                disabled={controller.generating}
                onClick={() => void controller.runGenerate()}
                className="inline-flex h-6 items-center gap-1 rounded-md border border-border bg-muted/60 px-2 text-[11px] text-foreground hover:bg-accent disabled:opacity-50"
                title="重新生成速览"
              >
                <RefreshCwIcon
                  className={cn("size-3", controller.generating && "animate-spin")}
                  aria-hidden
                />
                刷新
              </button>
            ) : null}
          </div>
        </div>

        {/* Always show concise lineage breadcrumb when session belongs to a fork chain or has links */}
        {lineageView.ancestors.length > 0 || lineageView.manualLinks.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">
            <GitBranchIcon className="size-3 shrink-0 text-violet-300 light:text-violet-600" />
            {lineageView.ancestors.map((ancestor) => (
              <span key={ancestor.threadId} className="inline-flex items-center gap-1">
                <button
                  type="button"
                  onClick={() =>
                    jumpToThread({
                      environmentId: ancestor.environmentId,
                      threadId: ancestor.threadId,
                    })
                  }
                  className="max-w-[160px] truncate rounded px-1 py-0.5 text-foreground hover:bg-accent hover:underline"
                  title={`跳转到父会话：${ancestor.title}`}
                >
                  {ancestor.title}
                </button>
                <span>›</span>
              </span>
            ))}
            <span className="rounded bg-primary/15 px-1.5 py-0.5 font-medium text-foreground">
              当前
              {lineageView.siblingCount > 0 ? ` · ${lineageView.siblingCount} 同级分支` : ""}
              {lineageView.descendantCount > 0 ? ` · ${lineageView.descendantCount} 子分支` : ""}
            </span>
            {lineageView.manualLinks.slice(0, 2).map((link) => (
              <button
                key={link.linkId}
                type="button"
                onClick={() => jumpToThread(link.targetRef)}
                className="inline-flex max-w-[190px] items-center gap-1 truncate rounded-full border border-border bg-muted/50 px-2 py-0.5 text-foreground hover:bg-accent"
                title={`${link.relationLabel}：${link.targetTitle}${link.note ? ` (${link.note})` : ""}`}
              >
                <span className="text-muted-foreground">{link.relationLabel}:</span>
                <span className="truncate">{link.targetTitle}</span>
              </button>
            ))}
          </div>
        ) : null}

        {!collapsed ? (
          <ThreadSessionBriefBody
            threadRef={threadRef}
            threadTitle={threadTitle}
            projection={projection}
            mode="banner"
          />
        ) : null}
      </div>
    </div>
  );
}

export function ThreadSessionBriefSidebarPanel({
  threadRef,
  threadTitle,
  projection,
  onOpenInRightPanel,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly threadTitle?: string | undefined;
  readonly projection: BriefProjectionWithTransfers | null | undefined;
  readonly onOpenInRightPanel?: (() => void) | undefined;
}) {
  const navigate = useNavigate();
  const allThreads = useThreadShells();
  const manualLinks = useSessionRelationsStore((state) => state.links);
  const forkReasonByThreadKey = useSessionRelationsStore((state) => state.forkReasonByThreadKey);
  const openRightPanel = useRightPanelStore((state) => state.open);

  const lineageView = useMemo(() => {
    const envThreads = allThreads.filter(
      (entry) => entry.environmentId === threadRef.environmentId,
    );
    const allByKey = new Map(
      allThreads.map((entry) => [
        scopedThreadKey({ environmentId: entry.environmentId, threadId: entry.id }),
        {
          title: entry.title,
          ref: { environmentId: entry.environmentId, threadId: entry.id },
        },
      ]),
    );
    return buildSessionLineageView({
      currentRef: threadRef,
      currentTitle: threadTitle ?? projection?.thread.title,
      environmentThreads: envThreads,
      allThreadsByKey: allByKey,
      contextTransfers: projection?.contextTransfers,
      manualLinks,
      forkReasonByThreadKey,
    });
  }, [allThreads, forkReasonByThreadKey, manualLinks, projection, threadRef, threadTitle]);

  const jumpToThread = (target: ScopedThreadRef) => {
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(target),
    });
  };

  return (
    <ThreadDetailsSection
      headingId="thread-details-session-brief-heading"
      title="会话速览（Brief）"
      actions={
        <div className="flex items-center gap-1">
          {lineageView.totalRelatedCount > 0 ? (
            <button
              type="button"
              onClick={() => openRightPanel(threadRef, "notes")}
              title="在右侧打开完整多会话血缘与关系图"
              className="inline-flex items-center gap-1 rounded-full border border-violet-500/40 bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-medium text-violet-200 transition hover:bg-violet-500/25 light:text-violet-700"
            >
              <GitBranchIcon className="size-2.5" aria-hidden />
              <span>{lineageView.totalRelatedCount}</span>
            </button>
          ) : null}
          {onOpenInRightPanel ? (
            <button
              type="button"
              onClick={onOpenInRightPanel}
              title="在右侧产物面板打开完整视图"
              className="inline-flex items-center gap-1 rounded px-1 py-0.5 text-2xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <Maximize2Icon className="size-3" aria-hidden />
            </button>
          ) : null}
        </div>
      }
    >
      <div data-thread-session-brief className="space-y-2 px-1 pb-1">
        {lineageView.ancestors.length > 0 || lineageView.manualLinks.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1 rounded-md border border-border/70 bg-muted/40 px-2 py-1 text-[11px] text-muted-foreground">
            <GitBranchIcon className="size-3 shrink-0 text-violet-300 light:text-violet-600" />
            {lineageView.ancestors.map((ancestor) => (
              <span key={ancestor.threadId} className="inline-flex items-center gap-1">
                <button
                  type="button"
                  onClick={() =>
                    jumpToThread({
                      environmentId: ancestor.environmentId,
                      threadId: ancestor.threadId,
                    })
                  }
                  className="max-w-[120px] truncate text-foreground hover:underline"
                  title={`跳转到父会话：${ancestor.title}`}
                >
                  {ancestor.title}
                </button>
                <span>›</span>
              </span>
            ))}
            <span className="font-medium text-foreground">当前</span>
          </div>
        ) : null}
        <ThreadSessionBriefBody
          threadRef={threadRef}
          threadTitle={threadTitle}
          projection={projection}
          mode="full"
        />
      </div>
    </ThreadDetailsSection>
  );
}
