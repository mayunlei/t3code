import type { ServerProvider } from "@t3tools/contracts";
import { ChevronDownIcon, ChevronRightIcon, CoinsIcon, Maximize2Icon } from "lucide-react";
import { useMemo, useState } from "react";

import {
  formatTokenCountCompact,
  summarizeSessionTokenUsage,
  type SessionModelTokenUsage,
  type SessionTokenUsageProjection,
} from "../../lib/sessionTokenUsage";
import { cn } from "../../lib/utils";
import { ThreadDetailsSection } from "./ThreadDetailsSection";

const MODEL_BAR_COLORS = [
  "bg-blue-400",
  "bg-emerald-400",
  "bg-amber-400",
  "bg-purple-400",
  "bg-rose-400",
  "bg-cyan-400",
] as const;

const MODEL_DOT_COLORS = [
  "bg-blue-400",
  "bg-emerald-400",
  "bg-amber-400",
  "bg-purple-400",
  "bg-rose-400",
  "bg-cyan-400",
] as const;

function modelColorIndex(index: number): number {
  return index % MODEL_BAR_COLORS.length;
}

function formatExact(value: number): string {
  return value.toLocaleString();
}

function ModelBreakdownRow({
  entry,
  colorIndex,
  mode,
}: {
  readonly entry: SessionModelTokenUsage;
  readonly colorIndex: number;
  readonly mode: "compact" | "full";
}) {
  const dotClass = MODEL_DOT_COLORS[modelColorIndex(colorIndex)];
  return (
    <div className="space-y-1 rounded-lg border border-border/70 bg-background/55 px-2 py-1.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className={cn("size-2 shrink-0 rounded-full", dotClass)} />
          <span
            className="truncate font-mono text-xs font-medium text-foreground"
            title={`${entry.providerLabel} · ${entry.model}`}
          >
            {entry.model}
          </span>
        </div>
        <span
          className="shrink-0 font-mono text-xs font-semibold text-foreground tabular-nums"
          title={`合计 ${formatExact(entry.totalTokens)} tokens (${entry.sharePercent}%)`}
        >
          {formatTokenCountCompact(entry.totalTokens)}
        </span>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-3xs text-muted-foreground">
        <div className="flex items-center gap-1.5">
          <span className="rounded border border-border/70 bg-secondary px-1 py-px text-3xs text-foreground/90">
            {entry.providerLabel}
          </span>
          <span className="tabular-nums">
            {entry.calls} 次调用
            {entry.subagentCalls > 0 ? `（含子代理 ${entry.subagentCalls}）` : ""}
          </span>
        </div>
        <span className="tabular-nums">{entry.sharePercent}%</span>
      </div>

      <div
        className={cn(
          "grid gap-x-2 gap-y-0.5 pt-0.5 text-3xs text-muted-foreground tabular-nums",
          mode === "full" ? "grid-cols-4" : "grid-cols-2",
        )}
      >
        <div title={`输入 ${formatExact(entry.inputTokens)}`}>
          输入 <span className="font-mono text-foreground">{formatTokenCountCompact(entry.inputTokens)}</span>
        </div>
        <div title={`输出 ${formatExact(entry.outputTokens)}`}>
          输出 <span className="font-mono text-foreground">{formatTokenCountCompact(entry.outputTokens)}</span>
        </div>
        {entry.cachedInputTokens > 0 ? (
          <div title={`缓存命中 ${formatExact(entry.cachedInputTokens)}`}>
            缓存读{" "}
            <span className="font-mono text-foreground">
              {formatTokenCountCompact(entry.cachedInputTokens)}
            </span>
          </div>
        ) : null}
        {entry.cacheCreationTokens > 0 ? (
          <div title={`缓存写入 ${formatExact(entry.cacheCreationTokens)}`}>
            缓存写{" "}
            <span className="font-mono text-foreground">
              {formatTokenCountCompact(entry.cacheCreationTokens)}
            </span>
          </div>
        ) : null}
        {entry.reasoningTokens > 0 ? (
          <div title={`推理 ${formatExact(entry.reasoningTokens)}`}>
            推理{" "}
            <span className="font-mono text-foreground">
              {formatTokenCountCompact(entry.reasoningTokens)}
            </span>
          </div>
        ) : null}
        {entry.otherInputTokens + entry.otherOutputTokens > 0 ? (
          <div
            title={`其他(内部子代理/压缩) 输入 ${formatExact(entry.otherInputTokens)} / 输出 ${formatExact(entry.otherOutputTokens)}`}
          >
            其他{" "}
            <span className="font-mono text-foreground">
              {formatTokenCountCompact(entry.otherInputTokens + entry.otherOutputTokens)}
            </span>
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function ThreadSessionTokenUsageBody({
  projection,
  providers,
  mode = "compact",
}: {
  readonly projection: SessionTokenUsageProjection | null | undefined;
  readonly providers: readonly ServerProvider[];
  readonly mode?: "compact" | "full";
}) {
  const summary = useMemo(
    () => summarizeSessionTokenUsage(projection, providers),
    [projection, providers],
  );
  const [showCalls, setShowCalls] = useState(mode === "full");

  if (summary.totals.callCount === 0) {
    return (
      <div
        className={cn(
          "text-muted-foreground",
          mode === "compact" ? "px-2.5 pb-1 text-2xs" : "text-xs",
        )}
        data-thread-session-token-usage
      >
        当前会话暂无 Token 消耗记录，模型完成一轮调用后将自动按模型统计显示。
      </div>
    );
  }

  return (
    <div
      className={cn("space-y-2.5", mode === "compact" ? "px-2.5 pb-1 text-xs" : "text-sm")}
      data-thread-session-token-usage
    >
      {/* Session Total Summary */}
      <div className="rounded-lg border border-border/80 bg-background/70 p-2">
        <div className="flex items-baseline justify-between gap-2">
          <span className="inline-flex items-center gap-1 text-2xs font-medium text-muted-foreground">
            <CoinsIcon className="size-3" aria-hidden />
            本会话总消耗
          </span>
          <span
            className="font-mono text-sm font-semibold text-foreground tabular-nums"
            title={`${formatExact(summary.totals.totalTokens)} tokens`}
          >
            {formatTokenCountCompact(summary.totals.totalTokens)}
          </span>
        </div>

        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-3xs text-muted-foreground tabular-nums">
          <span>
            输入 <strong className="font-mono text-foreground">{formatTokenCountCompact(summary.totals.inputTokens)}</strong>
          </span>
          <span>
            输出 <strong className="font-mono text-foreground">{formatTokenCountCompact(summary.totals.outputTokens)}</strong>
          </span>
          {summary.totals.cachedInputTokens > 0 ? (
            <span>
              缓存读{" "}
              <strong className="font-mono text-foreground">
                {formatTokenCountCompact(summary.totals.cachedInputTokens)}
              </strong>
            </span>
          ) : null}
          <span>
            {summary.totals.modelCount} 个模型 · {summary.totals.callCount} 次调用
          </span>
        </div>

        {/* Stacked multi-model share bar */}
        {summary.byModel.length > 0 ? (
          <div
            className="mt-2 flex h-1.5 w-full overflow-hidden rounded-full bg-secondary"
            aria-label="各模型 Token 占比"
          >
            {summary.byModel.map((entry, index) => (
              <div
                key={entry.key}
                className={cn("h-full first:rounded-l-full last:rounded-r-full", MODEL_BAR_COLORS[modelColorIndex(index)])}
                style={{ width: `${Math.max(entry.sharePercent, 2)}%` }}
                title={`${entry.model}: ${formatExact(entry.totalTokens)} (${entry.sharePercent}%)`}
              />
            ))}
          </div>
        ) : null}
      </div>

      {/* Per-Model Breakdown */}
      <div className="space-y-1.5">
        <div className="text-2xs font-medium text-muted-foreground">按模型分布</div>
        <div className="space-y-1.5">
          {summary.byModel.map((entry, index) => (
            <ModelBreakdownRow key={entry.key} entry={entry} colorIndex={index} mode={mode} />
          ))}
        </div>
      </div>

      {/* Expandable Per-Call Timeline */}
      {summary.calls.length > 0 ? (
        <div className="space-y-1">
          <button
            type="button"
            onClick={() => setShowCalls((open) => !open)}
            className="inline-flex items-center gap-1 text-2xs font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            {showCalls ? (
              <ChevronDownIcon className="size-3" aria-hidden />
            ) : (
              <ChevronRightIcon className="size-3" aria-hidden />
            )}
            调用明细 ({summary.calls.length})
          </button>
          {showCalls ? (
            <div
              className={cn(
                "space-y-1 overflow-y-auto",
                mode === "compact" ? "max-h-40 pr-0.5" : "max-h-80 pr-1",
              )}
            >
              {[...summary.calls].toReversed().map((call) => (
                <div
                  key={call.id}
                  className="flex items-center justify-between gap-2 rounded-md border border-border/60 bg-background/45 px-2 py-1 text-3xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1">
                      <span className="text-muted-foreground tabular-nums">#{call.ordinal}</span>
                      <span className="truncate font-mono text-foreground">{call.model}</span>
                      {call.isSubagent ? (
                        <span className="shrink-0 rounded bg-purple-500/20 px-1 text-4xs text-purple-300">
                          子代理
                        </span>
                      ) : null}
                    </div>
                    <div className="text-muted-foreground tabular-nums">
                      {call.providerLabel} · 入 {formatTokenCountCompact(call.inputTokens)} / 出{" "}
                      {formatTokenCountCompact(call.outputTokens)}
                      {call.cachedInputTokens > 0
                        ? ` / 缓 ${formatTokenCountCompact(call.cachedInputTokens)}`
                        : ""}
                    </div>
                  </div>
                  <span
                    className="shrink-0 font-mono font-medium text-foreground tabular-nums"
                    title={`${formatExact(call.totalTokens)} tokens`}
                  >
                    {formatTokenCountCompact(call.totalTokens)}
                  </span>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {summary.totals.hasEstimatedFallback ? (
        <div className="text-3xs text-muted-foreground/85">
          注：部分旧轮次未上报分轮增量，已按上下文快照安全折算。
        </div>
      ) : null}
    </div>
  );
}

export function ThreadSessionTokenUsagePanel({
  projection,
  providers,
  onOpenInRightPanel,
}: {
  readonly projection: SessionTokenUsageProjection | null | undefined;
  readonly providers: readonly ServerProvider[];
  readonly onOpenInRightPanel?: (() => void) | undefined;
}) {
  return (
    <ThreadDetailsSection
      headingId="thread-details-session-tokens-heading"
      title="本会话 Token 消耗"
      actions={
        onOpenInRightPanel ? (
          <button
            type="button"
            onClick={onOpenInRightPanel}
            title="在右侧产物面板打开完整视图"
            className="inline-flex items-center gap-1 rounded px-1 py-0.5 text-2xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <Maximize2Icon className="size-3" aria-hidden />
          </button>
        ) : undefined
      }
    >
      <ThreadSessionTokenUsageBody projection={projection} providers={providers} mode="compact" />
    </ThreadDetailsSection>
  );
}
