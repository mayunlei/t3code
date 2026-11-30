import type {
  ModelSelection,
  OrchestrationV2ThreadProjection,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderThreadId,
  ServerProvider,
} from "@t3tools/contracts";

export interface SessionModelCallUsage {
  readonly id: string;
  readonly ordinal: number;
  readonly model: string;
  readonly driver: string;
  readonly providerLabel: string;
  readonly isSubagent: boolean;
  readonly status: string;
  readonly source: "turn_usage" | "snapshot_fallback" | "context_usage";
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cachedInputTokens: number;
  readonly cacheCreationTokens: number;
  readonly reasoningTokens: number;
  readonly otherInputTokens: number;
  readonly otherOutputTokens: number;
  readonly totalTokens: number;
  readonly startedAt: string | null;
  readonly completedAt: string | null;
}

export interface SessionModelTokenUsage {
  readonly key: string;
  readonly model: string;
  readonly driver: string;
  readonly providerLabel: string;
  readonly calls: number;
  readonly mainCalls: number;
  readonly subagentCalls: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cachedInputTokens: number;
  readonly cacheCreationTokens: number;
  readonly reasoningTokens: number;
  readonly otherInputTokens: number;
  readonly otherOutputTokens: number;
  readonly totalTokens: number;
  readonly sharePercent: number;
}

export interface SessionTokenUsageTotals {
  readonly totalTokens: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cachedInputTokens: number;
  readonly cacheCreationTokens: number;
  readonly reasoningTokens: number;
  readonly otherInputTokens: number;
  readonly otherOutputTokens: number;
  readonly callCount: number;
  readonly modelCount: number;
  readonly hasEstimatedFallback: boolean;
}

export type SessionTokenUsageProjection = Pick<
  OrchestrationV2ThreadProjection,
  "runs" | "attempts" | "nodes" | "subagents" | "providerThreads" | "providerTurns"
> & {
  readonly thread: {
    readonly modelSelection: ModelSelection;
  };
};

export interface SessionTokenUsageSummary {
  readonly totals: SessionTokenUsageTotals;
  readonly byModel: readonly SessionModelTokenUsage[];
  readonly calls: readonly SessionModelCallUsage[];
}

const DRIVER_LABELS: Readonly<Record<string, string>> = {
  claudeAgent: "Claude",
  codex: "Codex",
  opencode: "OpenCode",
  cursor: "Cursor",
  antigravity: "Antigravity",
  grok: "Grok",
  kiro: "Kiro",
  pi: "Pi",
  muse: "Muse",
  fx: "fx",
  acp: "ACP",
};

function formatDriverLabel(driver: string | null | undefined): string {
  if (!driver) return "Provider";
  return DRIVER_LABELS[driver] ?? driver;
}

function toIsoString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value;
  if (typeof value === "object" && "epochMillis" in value) {
    const epochMillis = (value as { readonly epochMillis: unknown }).epochMillis;
    if (typeof epochMillis === "number" && Number.isFinite(epochMillis)) {
      return new Date(epochMillis).toISOString();
    }
  }
  return null;
}

function nonNegative(value: number | null | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
}

function resolveProviderLabel(
  driver: ProviderDriverKind | string | undefined,
  providerInstanceId: ProviderInstanceId | null | undefined,
  providersById: ReadonlyMap<ProviderInstanceId, ServerProvider>,
): { readonly driver: string; readonly providerLabel: string } {
  const provider =
    providerInstanceId !== null && providerInstanceId !== undefined
      ? providersById.get(providerInstanceId)
      : undefined;
  const resolvedDriver = driver ?? provider?.driver ?? "unknown";
  return {
    driver: resolvedDriver,
    providerLabel: formatDriverLabel(resolvedDriver),
  };
}

export function formatTokenCountCompact(value: number): string {
  const safe = nonNegative(value);
  if (safe >= 1_000_000) {
    const millions = safe / 1_000_000;
    return `${millions >= 10 ? millions.toFixed(1) : millions.toFixed(2)}M`;
  }
  if (safe >= 1_000) {
    const thousands = safe / 1_000;
    return `${thousands >= 100 ? Math.round(thousands) : thousands.toFixed(1)}K`;
  }
  return String(safe);
}

/**
 * Aggregates per-session token usage broken down cleanly by each invoked model and provider.
 * Prefers exact per-turn `turnTokenUsage` deltas; falls back safely to turn snapshots or live
 * `contextUsage` without double-counting cumulative snapshots on the same provider thread.
 */
export function summarizeSessionTokenUsage(
  projection: SessionTokenUsageProjection | null | undefined,
  providers: readonly ServerProvider[] = [],
): SessionTokenUsageSummary {
  const empty: SessionTokenUsageSummary = {
    totals: {
      totalTokens: 0,
      inputTokens: 0,
      outputTokens: 0,
      cachedInputTokens: 0,
      cacheCreationTokens: 0,
      reasoningTokens: 0,
      otherInputTokens: 0,
      otherOutputTokens: 0,
      callCount: 0,
      modelCount: 0,
      hasEstimatedFallback: false,
    },
    byModel: [],
    calls: [],
  };
  if (!projection) return empty;

  const providersById = new Map<ProviderInstanceId, ServerProvider>(
    providers.map((provider) => [provider.instanceId, provider]),
  );
  const runsById = new Map(projection.runs.map((run) => [run.id, run]));
  const attemptsById = new Map(projection.attempts.map((attempt) => [attempt.id, attempt]));
  const nodesById = new Map(projection.nodes.map((node) => [node.id, node]));
  const providerThreadsById = new Map(
    projection.providerThreads.map((providerThread) => [providerThread.id, providerThread]),
  );
  const subagentsByNodeId = new Map(
    projection.subagents.map((subagent) => [subagent.id, subagent]),
  );
  const subagentsByProviderThreadId = new Map(
    projection.subagents.flatMap((subagent) =>
      subagent.providerThreadId !== null ? [[subagent.providerThreadId, subagent] as const] : [],
    ),
  );

  const calls: SessionModelCallUsage[] = [];
  let hasEstimatedFallback = false;

  // Track previous fallback tokenUsage snapshot per providerThreadId to compute safe deltas
  // when a provider emits cumulative snapshots without per-turn `turnTokenUsage`.
  const prevFallbackByThread = new Map<
    ProviderThreadId,
    { input: number; output: number; cached: number; reasoning: number; used: number }
  >();

  const sortedTurns = [...projection.providerTurns].toSorted((a, b) => a.ordinal - b.ordinal);

  for (const turn of sortedTurns) {
    if (turn.promptDropped === true) continue;

    const attempt = turn.runAttemptId !== null ? attemptsById.get(turn.runAttemptId) : undefined;
    const node = nodesById.get(turn.nodeId);
    const run =
      (attempt ? runsById.get(attempt.runId) : undefined) ??
      (node?.runId !== null && node?.runId !== undefined ? runsById.get(node.runId) : undefined);
    const providerThread = providerThreadsById.get(turn.providerThreadId);
    const subagent =
      subagentsByNodeId.get(turn.nodeId) ?? subagentsByProviderThreadId.get(turn.providerThreadId);
    const isSubagent =
      subagent !== undefined ||
      node?.kind === "subagent" ||
      (providerThread !== undefined &&
        providerThread.ownerNodeId !== null &&
        nodesById.get(providerThread.ownerNodeId)?.kind === "subagent");

    const { driver, providerLabel } = resolveProviderLabel(
      providerThread?.driver ?? subagent?.driver,
      providerThread?.providerInstanceId ??
        attempt?.providerInstanceId ??
        run?.providerInstanceId ??
        subagent?.providerInstanceId ??
        projection.thread.modelSelection.instanceId,
      providersById,
    );

    const reportedModels = turn.turnTokenUsage?.models?.filter((m) => m.trim().length > 0) ?? [];
    const model =
      turn.model?.trim() ||
      (reportedModels.length === 1
        ? reportedModels[0]!
        : reportedModels.length > 1
          ? reportedModels.join(" + ")
          : undefined) ||
      subagent?.executedModel?.trim() ||
      subagent?.modelSelection?.model?.trim() ||
      subagent?.model?.trim() ||
      run?.modelSelection.model?.trim() ||
      providerThread?.nativeMetadata?.modelSelection?.model?.trim() ||
      projection.thread.modelSelection.model?.trim() ||
      "Unknown model";

    if (
      turn.turnTokenUsage !== undefined &&
      turn.turnTokenUsage.usageStatus !== "unavailable" &&
      turn.turnTokenUsage.localCommand !== true
    ) {
      const usage = turn.turnTokenUsage;
      const inputTokens = nonNegative(usage.inputTokens);
      const outputTokens = nonNegative(usage.outputTokens);
      const cachedInputTokens = nonNegative(usage.cachedInputTokens);
      const cacheCreationTokens = nonNegative(usage.cacheCreationTokens);
      const reasoningTokens = nonNegative(usage.reasoningTokens);
      const otherInputTokens = nonNegative(usage.otherUsage?.inputTokens);
      const otherOutputTokens = nonNegative(usage.otherUsage?.outputTokens);
      const totalTokens = inputTokens + outputTokens + otherInputTokens + otherOutputTokens;

      if (totalTokens > 0 || cachedInputTokens > 0 || cacheCreationTokens > 0) {
        calls.push({
          id: turn.id,
          ordinal: turn.ordinal,
          model,
          driver,
          providerLabel,
          isSubagent,
          status: turn.status,
          source: "turn_usage",
          inputTokens,
          outputTokens,
          cachedInputTokens,
          cacheCreationTokens,
          reasoningTokens,
          otherInputTokens,
          otherOutputTokens,
          totalTokens,
          startedAt: toIsoString(turn.startedAt),
          completedAt: toIsoString(turn.completedAt),
        });
      }
      continue;
    }

    if (turn.tokenUsage !== undefined) {
      const snap = turn.tokenUsage;
      const snapInput = nonNegative(snap.inputTokens);
      const snapOutput = nonNegative(snap.outputTokens);
      const snapCached = nonNegative(snap.cachedInputTokens);
      const snapReasoning = nonNegative(snap.reasoningOutputTokens);
      const snapUsed = nonNegative(snap.usedTokens);

      const prev = prevFallbackByThread.get(turn.providerThreadId);
      const hasSplit = snapInput > 0 || snapOutput > 0;
      let inputTokens = 0;
      let outputTokens = 0;
      let cachedInputTokens = 0;
      let reasoningTokens = 0;
      let totalTokens = 0;

      if (hasSplit) {
        const isCumulative =
          prev !== undefined &&
          snapInput >= prev.input &&
          snapOutput >= prev.output &&
          snapInput + snapOutput >= prev.input + prev.output;
        inputTokens = isCumulative ? snapInput - prev.input : snapInput;
        outputTokens = isCumulative ? snapOutput - prev.output : snapOutput;
        cachedInputTokens =
          isCumulative && snapCached >= prev.cached ? snapCached - prev.cached : snapCached;
        reasoningTokens =
          isCumulative && snapReasoning >= prev.reasoning
            ? snapReasoning - prev.reasoning
            : snapReasoning;
        totalTokens = inputTokens + outputTokens;
      } else if (snapUsed > 0) {
        const delta = prev !== undefined && snapUsed >= prev.used ? snapUsed - prev.used : snapUsed;
        inputTokens = delta;
        totalTokens = delta;
      }

      prevFallbackByThread.set(turn.providerThreadId, {
        input: Math.max(prev?.input ?? 0, snapInput),
        output: Math.max(prev?.output ?? 0, snapOutput),
        cached: Math.max(prev?.cached ?? 0, snapCached),
        reasoning: Math.max(prev?.reasoning ?? 0, snapReasoning),
        used: Math.max(prev?.used ?? 0, snapUsed),
      });

      if (totalTokens > 0) {
        hasEstimatedFallback = true;
        calls.push({
          id: turn.id,
          ordinal: turn.ordinal,
          model,
          driver,
          providerLabel,
          isSubagent,
          status: turn.status,
          source: "snapshot_fallback",
          inputTokens,
          outputTokens,
          cachedInputTokens,
          cacheCreationTokens: 0,
          reasoningTokens,
          otherInputTokens: 0,
          otherOutputTokens: 0,
          totalTokens,
          startedAt: toIsoString(turn.startedAt),
          completedAt: toIsoString(turn.completedAt),
        });
      }
    }
  }

  // Live fallback if no providerTurns have recorded usage yet, using active providerThreads.contextUsage.
  if (calls.length === 0) {
    let ordinal = 1;
    for (const providerThread of projection.providerThreads) {
      const ctx = providerThread.contextUsage;
      if (!ctx) continue;
      const inputTokens = nonNegative(ctx.inputTokens ?? ctx.lastInputTokens);
      const outputTokens = nonNegative(ctx.outputTokens ?? ctx.lastOutputTokens);
      const cachedInputTokens = nonNegative(ctx.cachedInputTokens ?? ctx.lastCachedInputTokens);
      const reasoningTokens = nonNegative(
        ctx.reasoningOutputTokens ?? ctx.lastReasoningOutputTokens,
      );
      const totalTokens =
        inputTokens + outputTokens > 0
          ? inputTokens + outputTokens
          : nonNegative(ctx.totalProcessedTokens ?? ctx.usedTokens);
      if (totalTokens <= 0) continue;

      const { driver, providerLabel } = resolveProviderLabel(
        providerThread.driver,
        providerThread.providerInstanceId,
        providersById,
      );
      const subagent = subagentsByProviderThreadId.get(providerThread.id);
      const model =
        subagent?.executedModel?.trim() ||
        subagent?.modelSelection?.model?.trim() ||
        providerThread.nativeMetadata?.modelSelection?.model?.trim() ||
        projection.thread.modelSelection.model?.trim() ||
        "Unknown model";

      hasEstimatedFallback = true;
      calls.push({
        id: `ctx:${providerThread.id}`,
        ordinal: ordinal++,
        model,
        driver,
        providerLabel,
        isSubagent: subagent !== undefined,
        status: providerThread.status,
        source: "context_usage",
        inputTokens: inputTokens > 0 ? inputTokens : totalTokens,
        outputTokens,
        cachedInputTokens,
        cacheCreationTokens: 0,
        reasoningTokens,
        otherInputTokens: 0,
        otherOutputTokens: 0,
        totalTokens,
        startedAt: null,
        completedAt: null,
      });
    }
  }

  const byModelMap = new Map<
    string,
    {
      key: string;
      model: string;
      driver: string;
      providerLabel: string;
      calls: number;
      mainCalls: number;
      subagentCalls: number;
      inputTokens: number;
      outputTokens: number;
      cachedInputTokens: number;
      cacheCreationTokens: number;
      reasoningTokens: number;
      otherInputTokens: number;
      otherOutputTokens: number;
      totalTokens: number;
    }
  >();

  let totalTokens = 0;
  let totalInput = 0;
  let totalOutput = 0;
  let totalCached = 0;
  let totalCacheCreation = 0;
  let totalReasoning = 0;
  let totalOtherInput = 0;
  let totalOtherOutput = 0;

  for (const call of calls) {
    totalTokens += call.totalTokens;
    totalInput += call.inputTokens;
    totalOutput += call.outputTokens;
    totalCached += call.cachedInputTokens;
    totalCacheCreation += call.cacheCreationTokens;
    totalReasoning += call.reasoningTokens;
    totalOtherInput += call.otherInputTokens;
    totalOtherOutput += call.otherOutputTokens;

    const key = `${call.driver}::${call.model}`;
    const existing = byModelMap.get(key);
    if (existing) {
      existing.calls += 1;
      existing.mainCalls += call.isSubagent ? 0 : 1;
      existing.subagentCalls += call.isSubagent ? 1 : 0;
      existing.inputTokens += call.inputTokens;
      existing.outputTokens += call.outputTokens;
      existing.cachedInputTokens += call.cachedInputTokens;
      existing.cacheCreationTokens += call.cacheCreationTokens;
      existing.reasoningTokens += call.reasoningTokens;
      existing.otherInputTokens += call.otherInputTokens;
      existing.otherOutputTokens += call.otherOutputTokens;
      existing.totalTokens += call.totalTokens;
    } else {
      byModelMap.set(key, {
        key,
        model: call.model,
        driver: call.driver,
        providerLabel: call.providerLabel,
        calls: 1,
        mainCalls: call.isSubagent ? 0 : 1,
        subagentCalls: call.isSubagent ? 1 : 0,
        inputTokens: call.inputTokens,
        outputTokens: call.outputTokens,
        cachedInputTokens: call.cachedInputTokens,
        cacheCreationTokens: call.cacheCreationTokens,
        reasoningTokens: call.reasoningTokens,
        otherInputTokens: call.otherInputTokens,
        otherOutputTokens: call.otherOutputTokens,
        totalTokens: call.totalTokens,
      });
    }
  }

  const byModel: SessionModelTokenUsage[] = [...byModelMap.values()]
    .toSorted(
      (a, b) =>
        b.totalTokens - a.totalTokens ||
        b.calls - a.calls ||
        a.model.localeCompare(b.model),
    )
    .map((entry) => ({
      ...entry,
      sharePercent:
        totalTokens > 0 ? Math.round((entry.totalTokens / totalTokens) * 1000) / 10 : 0,
    }));

  return {
    totals: {
      totalTokens,
      inputTokens: totalInput,
      outputTokens: totalOutput,
      cachedInputTokens: totalCached,
      cacheCreationTokens: totalCacheCreation,
      reasoningTokens: totalReasoning,
      otherInputTokens: totalOtherInput,
      otherOutputTokens: totalOtherOutput,
      callCount: calls.length,
      modelCount: byModel.length,
      hasEstimatedFallback,
    },
    byModel,
    calls,
  };
}
