import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import type { ScopedThreadRef, ServerProvider } from "@t3tools/contracts";
import {
  BookOpenIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CopyIcon,
  FileTextIcon,
  LayersIcon,
  Loader2Icon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  SparklesIcon,
  Trash2Icon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import {
  fetchLocalBriefModels,
  type LocalBriefModelsResponse,
} from "../../lib/sessionBrief";
import {
  deleteSessionKnowledgeEntry,
  formatKnowledgeIndexWithStats,
  listSessionKnowledgeBases,
  searchSessionKnowledgeBase,
  SESSION_KB_CATEGORIES,
  SESSION_KB_CATEGORY_LABELS,
  type SessionKnowledgeCategory,
  type SessionKnowledgeEntry,
  type SessionKnowledgeListItem,
  type SessionKnowledgeSearchHit,
} from "../../lib/sessionCompaction";
import { formatTokenCountCompact } from "../../lib/sessionTokenUsage";
import { cn } from "../../lib/utils";
import { useSessionBriefStore } from "../../sessionBriefStore";
import { useSessionKnowledgeStore } from "../../sessionKnowledgeStore";
import {
  useSessionKnowledgeCompactionController,
  type SessionKnowledgeProjection,
} from "./ComposerCompactionBanner";

const CATEGORY_BADGE_STYLES: Readonly<Record<SessionKnowledgeCategory, string>> = {
  goal: "border-blue-500/40 bg-blue-500/12 text-blue-300 light:text-blue-700",
  decision: "border-amber-500/40 bg-amber-500/12 text-amber-300 light:text-amber-700",
  architecture: "border-violet-500/40 bg-violet-500/12 text-violet-300 light:text-violet-700",
  finding: "border-rose-500/40 bg-rose-500/12 text-rose-300 light:text-rose-700",
  artifact: "border-emerald-500/40 bg-emerald-500/12 text-emerald-300 light:text-emerald-700",
  todo: "border-cyan-500/40 bg-cyan-500/12 text-cyan-300 light:text-cyan-700",
};

const THRESHOLD_PRESETS = [
  { label: "2步回本 120K", recommendTokens: 120_000, criticalTokens: 180_000 },
  { label: "均衡 165K / 1/10线", recommendTokens: 165_000, criticalTokens: 220_000 },
  { label: "严格 1/10 (220K/300K)", recommendTokens: 220_000, criticalTokens: 300_000 },
] as const;

function KnowledgeEntryCard({
  sourceThreadId,
  sourceThreadTitle,
  entry,
  isMounted,
  canDelete,
  showSourceThread,
  onToggleMount,
  onDelete,
}: {
  readonly sourceThreadId: string;
  readonly sourceThreadTitle: string;
  readonly entry: SessionKnowledgeEntry;
  readonly isMounted: boolean;
  readonly canDelete: boolean;
  readonly showSourceThread: boolean;
  readonly onToggleMount: () => void;
  readonly onDelete?: (() => void) | undefined;
}) {
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);

  const handleCopyRef = () => {
    void navigator.clipboard?.writeText(`@kb:${entry.id}`);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div
      className={cn(
        "rounded-lg border p-2.5 text-xs transition",
        isMounted
          ? "border-primary/60 bg-primary/8"
          : "border-border/80 bg-card/60 hover:border-border",
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <button
          type="button"
          onClick={() => setExpanded((open) => !open)}
          className="flex min-w-0 flex-1 items-start gap-1.5 text-left"
        >
          {expanded ? (
            <ChevronDownIcon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
          ) : (
            <ChevronRightIcon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
          )}
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className={cn(
                  "rounded border px-1.5 py-px text-[10px] font-medium",
                  CATEGORY_BADGE_STYLES[entry.category],
                )}
              >
                {SESSION_KB_CATEGORY_LABELS[entry.category]}
              </span>
              <span className="font-semibold text-foreground">{entry.title}</span>
            </div>
            <p className="text-[11px] leading-relaxed text-muted-foreground">{entry.summary}</p>
            {showSourceThread ? (
              <div className="text-[10px] text-muted-foreground/85">
                来源会话：{sourceThreadTitle} ({sourceThreadId.slice(0, 8)})
              </div>
            ) : null}
          </div>
        </button>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={onToggleMount}
            className={cn(
              "inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition",
              isMounted
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border/80 bg-background/80 text-foreground hover:bg-accent",
            )}
            title={isMounted ? "点击取消挂载" : "按需挂载到下一条消息中发送给 Agent"}
          >
            {isMounted ? (
              <>
                <CheckIcon className="size-3" />
                已挂载
              </>
            ) : (
              <>
                <PlusIcon className="size-3" />
                按需引用
              </>
            )}
          </button>
        </div>
      </div>

      {expanded ? (
        <div className="mt-2.5 space-y-2 border-t border-border/60 pt-2">
          <div className="whitespace-pre-wrap break-words text-[11px] leading-relaxed text-foreground/95">
            {entry.content}
          </div>

          {entry.files.length > 0 ? (
            <div className="space-y-1">
              <div className="text-[10px] font-medium text-muted-foreground">关联文件</div>
              <div className="flex flex-wrap gap-1">
                {entry.files.map((file) => (
                  <span
                    key={file}
                    className="inline-flex items-center gap-1 rounded border border-border/70 bg-background/70 px-1.5 py-0.5 font-mono text-[10px] text-foreground/90"
                  >
                    <FileTextIcon className="size-2.5 text-muted-foreground" />
                    {file}
                  </span>
                ))}
              </div>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[10px] text-muted-foreground">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-mono">{entry.id}</span>
              {entry.keywords.slice(0, 4).map((kw) => (
                <span key={kw} className="rounded bg-secondary px-1.5 py-px text-foreground/80">
                  #{kw}
                </span>
              ))}
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleCopyRef}
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-accent hover:text-foreground"
                title={`复制 @kb:${entry.id}（在输入框粘贴即可按需展开）`}
              >
                {copied ? <CheckIcon className="size-3" /> : <CopyIcon className="size-3" />}
                {copied ? "已复制" : `复制 @kb:${entry.id}`}
              </button>
              {canDelete && onDelete ? (
                <button
                  type="button"
                  onClick={onDelete}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-rose-400 hover:bg-rose-500/15"
                  title="删除该知识卡片"
                >
                  <Trash2Icon className="size-3" />
                  删除
                </button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function ThreadSessionKnowledgeBody({
  threadRef,
  threadTitle,
  workspaceRoot,
  projection,
  providers,
  contextWindow,
  lastActivityAt,
  freshSessionAvailable = true,
  isWorking = false,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly threadTitle?: string | undefined;
  readonly workspaceRoot?: string | null | undefined;
  readonly projection: SessionKnowledgeProjection | null | undefined;
  readonly providers: readonly ServerProvider[];
  readonly contextWindow?: ContextWindowSnapshot | null | undefined;
  readonly lastActivityAt?: string | null | undefined;
  readonly freshSessionAvailable?: boolean | undefined;
  readonly isWorking?: boolean | undefined;
}) {
  const threadKey = scopedThreadKey(threadRef);
  const selectedModel = useSessionKnowledgeStore((state) => state.selectedModel);
  const setSelectedModel = useSessionKnowledgeStore((state) => state.setSelectedModel);
  const thresholds = useSessionKnowledgeStore((state) => state.thresholds);
  const updateThresholds = useSessionKnowledgeStore((state) => state.updateThresholds);
  const mountEntry = useSessionKnowledgeStore((state) => state.mountEntry);
  const setKnowledgeBase = useSessionKnowledgeStore((state) => state.setKnowledgeBase);
  const ollamaUrl = useSessionBriefStore((state) => state.ollamaUrl);

  const controller = useSessionKnowledgeCompactionController({
    threadRef,
    threadTitle,
    workspaceRoot,
    projection,
    providers,
    contextWindow,
    lastActivityAt,
    freshSessionAvailable,
    isWorking,
  });

  const [modelsInfo, setModelsInfo] = useState<LocalBriefModelsResponse | null>(null);
  const [scope, setScope] = useState<"current" | "all">("current");
  const [categoryFilter, setCategoryFilter] = useState<SessionKnowledgeCategory | "all">("all");
  const [query, setQuery] = useState("");
  const [globalHits, setGlobalHits] = useState<ReadonlyArray<SessionKnowledgeSearchHit>>([]);
  const [allKbList, setAllKbList] = useState<ReadonlyArray<SessionKnowledgeListItem>>([]);
  const [searchingGlobal, setSearchingGlobal] = useState(false);

  const loadModels = useCallback(() => {
    void fetchLocalBriefModels(ollamaUrl)
      .then(setModelsInfo)
      .catch(() => {});
  }, [ollamaUrl]);

  useEffect(() => {
    loadModels();
  }, [loadModels]);

  const loadGlobalResults = useCallback(async () => {
    setSearchingGlobal(true);
    try {
      const [list, hits] = await Promise.all([
        listSessionKnowledgeBases(),
        searchSessionKnowledgeBase({
          query,
          category: categoryFilter,
          limit: 30,
        }),
      ]);
      setAllKbList(list);
      setGlobalHits(hits);
    } finally {
      setSearchingGlobal(false);
    }
  }, [categoryFilter, query]);

  useEffect(() => {
    if (scope !== "all") return;
    const timer = window.setTimeout(() => {
      void loadGlobalResults();
    }, 180);
    return () => window.clearTimeout(timer);
  }, [loadGlobalResults, scope]);

  const chatModels = useMemo(
    () => (modelsInfo?.models ?? []).filter((model) => !model.isEmbedding),
    [modelsInfo],
  );

  const mountedSet = useMemo(
    () => new Set(controller.mountedRefs.map((ref) => `${ref.threadId}:${ref.entry.id}`)),
    [controller.mountedRefs],
  );

  const filteredCurrentEntries = useMemo(() => {
    const entries = controller.kb?.entries ?? [];
    const tokens = query
      .trim()
      .toLowerCase()
      .split(/[\s,，;；]+/)
      .filter(Boolean);
    return entries.filter((entry) => {
      if (categoryFilter !== "all" && entry.category !== categoryFilter) return false;
      if (tokens.length === 0) return true;
      const haystack = `${entry.id} ${entry.title} ${entry.summary} ${entry.content} ${entry.keywords.join(" ")} ${entry.files.join(" ")}`.toLowerCase();
      return tokens.every((token) => haystack.includes(token));
    });
  }, [categoryFilter, controller.kb?.entries, query]);

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { all: controller.kb?.entries.length ?? 0 };
    for (const entry of controller.kb?.entries ?? []) {
      counts[entry.category] = (counts[entry.category] ?? 0) + 1;
    }
    return counts;
  }, [controller.kb?.entries]);

  const handleDeleteEntry = async (entryId: string) => {
    const updated = await deleteSessionKnowledgeEntry(threadRef.threadId, entryId);
    if (updated) {
      setKnowledgeBase(updated);
      controller.unmountEntry(threadRef.threadId, entryId);
    }
  };

  const healthBadge =
    controller.compactionState?.pendingIndexBootstrap
      ? {
          label: "已压缩待重置",
          className: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300 light:text-emerald-700",
        }
      : controller.advice.level === "critical"
        ? {
            label: "强烈建议压缩",
            className: "border-rose-500/40 bg-rose-500/15 text-rose-300 light:text-rose-700",
          }
        : controller.advice.level === "recommend"
          ? {
              label: "建议压缩",
              className: "border-amber-500/40 bg-amber-500/15 text-amber-300 light:text-amber-700",
            }
          : {
              label: "上下文健康",
              className: "border-border/80 bg-secondary text-muted-foreground",
            };

  const isCompacting = controller.compacting !== null;

  return (
    <div className="space-y-3.5 text-xs">
      {/* 1. Compaction Health + Small Model Control Card */}
      <div className="space-y-2.5 rounded-lg border border-border/80 bg-card/65 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 font-semibold text-foreground">
            <SparklesIcon className="size-3.5 text-amber-400" />
            <span>上下文健康度与一键知识库压缩</span>
          </div>
          <span className={cn("rounded-full border px-2 py-0.5 text-[10px] font-medium", healthBadge.className)}>
            {healthBadge.label}
          </span>
        </div>

        <div className="grid grid-cols-3 gap-2 rounded-md border border-border/60 bg-background/60 p-2 text-[11px] tabular-nums">
          <div>
            <div className="text-[10px] text-muted-foreground">当前活跃上下文 C</div>
            <div className="font-mono font-semibold text-foreground">
              {formatTokenCountCompact(controller.advice.activeUsedTokens)}
              {controller.advice.usedPercent !== null ? ` (${controller.advice.usedPercent}%)` : ""}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-muted-foreground">压缩后新底噪 B (S+K)</div>
            <div className="font-mono font-semibold text-foreground">
              ~{formatTokenCountCompact(controller.advice.economics.postCompactionTotalTokens)}
              <span className="ml-1 text-[10px] text-muted-foreground">
                (1/{controller.advice.economics.totalCompressionFactor})
              </span>
            </div>
          </div>
          <div>
            <div className="text-[10px] text-muted-foreground">相对 0.1x Cache 收益</div>
            <div className="font-mono font-semibold text-emerald-400 light:text-emerald-700">
              {controller.advice.economics.beatsCacheImmediately
                ? "第1步即省 (≤1/10)"
                : controller.advice.economics.breakEvenSteps !== null
                  ? `≥${controller.advice.economics.breakEvenSteps}步回本 · 省${controller.advice.economics.projected10StepBilledSavingPercent}%`
                  : "--"}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] text-muted-foreground">
          <span>
            知识库索引上限：≤ {controller.advice.economics.targetIndexBudgetTokens} tokens
            {controller.kb
              ? `（当前实测 ${formatKnowledgeIndexWithStats(controller.kb).estimatedTokens} tokens）`
              : ""}
          </span>
          <span>
            严格 1/10 线：{formatTokenCountCompact(controller.advice.economics.strictOneTenthThresholdTokens)}
          </span>
        </div>

        {/* Model + Threshold Picker */}
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <span>蒸馏小模型</span>
            <select
              value={selectedModel}
              onChange={(event) => setSelectedModel(event.target.value)}
              className="rounded-md border border-border bg-background px-2 py-1 text-[11px] text-foreground outline-none focus:border-ring"
            >
              <option value="auto">
                自动推荐{modelsInfo?.recommendedModel ? ` (${modelsInfo.recommendedModel})` : " (Ollama)"}
              </option>
              {chatModels.map((model) => (
                <option key={model.name} value={model.name}>
                  {model.name}
                  {model.parameterSize ? ` · ${model.parameterSize}` : ""}
                </option>
              ))}
              <option value="local-only">仅本地规则归类（不调用模型）</option>
            </select>
          </label>
          <button
            type="button"
            onClick={loadModels}
            className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
            title="刷新本地 Ollama 小模型列表"
          >
            <RefreshCwIcon className="size-3" />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="text-muted-foreground">提醒阈值：</span>
          {THRESHOLD_PRESETS.map((preset) => {
            const active = thresholds.recommendTokens === preset.recommendTokens;
            return (
              <button
                key={preset.label}
                type="button"
                onClick={() =>
                  updateThresholds({
                    recommendTokens: preset.recommendTokens,
                    criticalTokens: preset.criticalTokens,
                  })
                }
                className={cn(
                  "rounded-md border px-2 py-0.5 text-[10px] transition",
                  active
                    ? "border-primary/70 bg-primary/15 font-medium text-foreground"
                    : "border-border/70 text-muted-foreground hover:bg-accent hover:text-foreground",
                )}
              >
                {preset.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          <button
            type="button"
            disabled={isCompacting || controller.visibleMessageCount === 0}
            onClick={() => void controller.runOneClickCompact({ incremental: false })}
            className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground transition hover:opacity-90 disabled:opacity-50"
          >
            {isCompacting ? (
              <>
                <Loader2Icon className="size-3.5 animate-spin" />
                正在蒸馏归类…
              </>
            ) : (
              <>
                <SparklesIcon className="size-3.5" />
                {controller.kb ? "全量重压缩并重置上下文" : "一键压缩为知识库"}
              </>
            )}
          </button>

          {controller.kb && controller.advice.messagesSinceCompact > 0 ? (
            <button
              type="button"
              disabled={isCompacting}
              onClick={() => void controller.runOneClickCompact({ incremental: true })}
              className="inline-flex items-center gap-1 rounded-md border border-border px-2.5 py-1.5 text-xs font-medium text-foreground hover:bg-accent disabled:opacity-50"
            >
              增量归类新增 {controller.advice.messagesSinceCompact} 条并重置
            </button>
          ) : null}
        </div>
      </div>

      {/* 2. Scope Switcher + Search + Category Filter */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex rounded-md border border-border/80 bg-background/60 p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setScope("current")}
              className={cn(
                "rounded px-2 py-0.5 font-medium transition",
                scope === "current"
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              本会话知识库 ({controller.kb?.entries.length ?? 0})
            </button>
            <button
              type="button"
              onClick={() => setScope("all")}
              className={cn(
                "rounded px-2 py-0.5 font-medium transition",
                scope === "all"
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              跨会话检索{allKbList.length > 0 ? ` (${allKbList.length})` : ""}
            </button>
          </div>

          {controller.mountedRefs.length > 0 ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-medium text-primary">
              <LayersIcon className="size-3" />
              已挂载 {controller.mountedRefs.length} 条待发送
            </span>
          ) : null}
        </div>

        <div className="relative">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="按关键词、文件名或卡片 ID 检索知识库（按需引用）…"
            className="w-full rounded-md border border-border bg-background py-1.5 pr-2.5 pl-8 text-xs text-foreground outline-none focus:border-ring"
          />
        </div>

        <div className="flex flex-wrap gap-1">
          <button
            type="button"
            onClick={() => setCategoryFilter("all")}
            className={cn(
              "rounded-md border px-2 py-0.5 text-[10px] transition",
              categoryFilter === "all"
                ? "border-primary/70 bg-primary/15 font-medium text-foreground"
                : "border-border/70 text-muted-foreground hover:bg-accent hover:text-foreground",
            )}
          >
            全部 {scope === "current" ? `(${categoryCounts.all ?? 0})` : ""}
          </button>
          {SESSION_KB_CATEGORIES.map((category) => (
            <button
              key={category}
              type="button"
              onClick={() => setCategoryFilter(category)}
              className={cn(
                "rounded-md border px-2 py-0.5 text-[10px] transition",
                categoryFilter === category
                  ? "border-primary/70 bg-primary/15 font-medium text-foreground"
                  : "border-border/70 text-muted-foreground hover:bg-accent hover:text-foreground",
              )}
            >
              {SESSION_KB_CATEGORY_LABELS[category]}
              {scope === "current" && (categoryCounts[category] ?? 0) > 0
                ? ` (${categoryCounts[category]})`
                : ""}
            </button>
          ))}
        </div>
      </div>

      {/* 3. Knowledge Entries List */}
      {scope === "current" ? (
        controller.kb ? (
          <div className="space-y-2">
            <div className="rounded-lg border border-border/70 bg-background/50 p-2 text-[11px] leading-relaxed text-muted-foreground">
              <div>
                <strong className="text-foreground">概览：</strong>
                {controller.kb.overview}
              </div>
              <div className="mt-0.5">
                <strong className="text-foreground">当前状态：</strong>
                {controller.kb.activeState}
              </div>
              <div className="mt-1 truncate font-mono text-[10px]" title={controller.kb.indexPath}>
                索引文件：{controller.kb.indexPath}
              </div>
            </div>

            {filteredCurrentEntries.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border/80 px-3 py-4 text-center text-[11px] text-muted-foreground">
                当前筛选条件下暂无匹配的知识卡片。
              </div>
            ) : (
              <div className="space-y-2">
                {filteredCurrentEntries.map((entry) => {
                  const key = `${controller.kb!.threadId}:${entry.id}`;
                  const isMounted = mountedSet.has(key);
                  return (
                    <KnowledgeEntryCard
                      key={entry.id}
                      sourceThreadId={controller.kb!.threadId}
                      sourceThreadTitle={controller.kb!.threadTitle}
                      entry={entry}
                      isMounted={isMounted}
                      canDelete
                      showSourceThread={false}
                      onToggleMount={() => {
                        if (isMounted) {
                          controller.unmountEntry(controller.kb!.threadId, entry.id);
                        } else {
                          mountEntry(threadKey, {
                            threadId: controller.kb!.threadId,
                            threadTitle: controller.kb!.threadTitle,
                            entry,
                          });
                        }
                      }}
                      onDelete={() => void handleDeleteEntry(entry.id)}
                    />
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-border/80 px-4 py-5 text-center text-[11px] text-muted-foreground">
            <BookOpenIcon className="size-5 opacity-70" />
            <div>当前会话尚未生成知识库。</div>
            <div>
              点击上方「一键压缩为知识库」，将由本机小模型把历史对话打散归类为结构化知识卡片，并重置为轻量新上下文。
            </div>
          </div>
        )
      ) : searchingGlobal ? (
        <div className="flex items-center justify-center gap-1.5 py-6 text-xs text-muted-foreground">
          <Loader2Icon className="size-3.5 animate-spin" />
          正在检索全部会话知识库…
        </div>
      ) : globalHits.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border/80 px-3 py-4 text-center text-[11px] text-muted-foreground">
          暂无跨会话知识库条目，可先对长会话执行一次「一键压缩为知识库」。
        </div>
      ) : (
        <div className="space-y-2">
          {globalHits.map((hit) => {
            const key = `${hit.threadId}:${hit.entry.id}`;
            const isMounted = mountedSet.has(key);
            return (
              <KnowledgeEntryCard
                key={key}
                sourceThreadId={hit.threadId}
                sourceThreadTitle={hit.threadTitle}
                entry={hit.entry}
                isMounted={isMounted}
                canDelete={false}
                showSourceThread={hit.threadId !== threadRef.threadId}
                onToggleMount={() => {
                  if (isMounted) {
                    controller.unmountEntry(hit.threadId, hit.entry.id);
                  } else {
                    mountEntry(threadKey, {
                      threadId: hit.threadId,
                      threadTitle: hit.threadTitle,
                      entry: hit.entry,
                    });
                  }
                }}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}
