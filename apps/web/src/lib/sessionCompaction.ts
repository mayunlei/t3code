import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";

import { resolvePrimaryEnvironmentHttpUrl } from "../environments/primary";
import type { SessionAnnotationRecord } from "../sessionAnnotationsStore";
import {
  DEFAULT_LOCAL_OLLAMA_URL,
  type SessionBriefProjection,
} from "./sessionBrief";
import type { SessionTokenUsageSummary } from "./sessionTokenUsage";

export const SESSION_KB_CATEGORIES = [
  "goal",
  "decision",
  "architecture",
  "finding",
  "artifact",
  "todo",
] as const;

export type SessionKnowledgeCategory = (typeof SESSION_KB_CATEGORIES)[number];

export const SESSION_KB_CATEGORY_LABELS: Readonly<Record<SessionKnowledgeCategory, string>> = {
  goal: "目标与约束",
  decision: "关键决策",
  architecture: "架构与代码",
  finding: "排查与发现",
  artifact: "产出与改动",
  todo: "待办与未决",
};

/**
 * Standard prompt-cache read multiplier (OpenAI Codex / Claude / Gemini implicit cache ~ 0.1x).
 * To beat warm cache IMMEDIATELY on cold-start Turn 1 (N=1), post-compaction base B = S + K
 * must satisfy: 1.0 * B <= 0.10 * C  <=>  B / C <= 1/10.
 */
export const DEFAULT_CACHE_READ_MULTIPLIER = 0.1;

/**
 * Empirically measured median fresh Step-1 system floor S (system prompt + tool schemas)
 * from local session-capture.db telemetry across 111 real fresh sessions.
 */
export const PROVIDER_SYSTEM_FLOOR_TOKENS: Readonly<Record<string, number>> = {
  codex: 28_000,
  antigravity: 20_500,
  claudeAgent: 18_000,
  cursor: 18_000,
  opencode: 18_000,
  default: 20_500,
};

/** Hard cap for injected KB directory index K so total base B = S + K stays minimal. */
export const KB_INDEX_MIN_TOKENS = 400;
export const KB_INDEX_MAX_TOKENS = 1_200;

export interface SessionKnowledgeEntry {
  readonly id: string;
  readonly category: SessionKnowledgeCategory;
  readonly title: string;
  readonly summary: string;
  readonly content: string;
  readonly keywords: ReadonlyArray<string>;
  readonly files: ReadonlyArray<string>;
  readonly sourceRange: string;
  readonly updatedAt: string;
  readonly filePath: string;
}

export interface SessionKnowledgeCompactionRun {
  readonly id: string;
  readonly createdAt: string;
  readonly model: string | null;
  readonly source: "ollama" | "heuristic";
  readonly messageCount: number;
  readonly callCount: number;
  readonly usedTokensBefore: number | null;
  readonly chunksProcessed: number;
  readonly entriesAdded: number;
  readonly entriesUpdated: number;
  readonly fallbackReason?: string | undefined;
}

export interface SessionKnowledgeBase {
  readonly threadId: string;
  readonly threadTitle: string;
  readonly workspaceRoot: string | null;
  readonly indexPath: string;
  readonly updatedAt: string;
  readonly overview: string;
  readonly activeState: string;
  readonly compactionCount: number;
  readonly lastCompactedMessageCount: number;
  readonly history: ReadonlyArray<SessionKnowledgeCompactionRun>;
  readonly entries: ReadonlyArray<SessionKnowledgeEntry>;
}

export interface SessionKnowledgeListItem {
  readonly threadId: string;
  readonly threadTitle: string;
  readonly overview: string;
  readonly entryCount: number;
  readonly compactionCount: number;
  readonly updatedAt: string;
  readonly indexPath: string;
}

export interface SessionKnowledgeSearchHit {
  readonly threadId: string;
  readonly threadTitle: string;
  readonly entry: SessionKnowledgeEntry;
  readonly score: number;
}

export interface MountedKnowledgeRef {
  readonly threadId: string;
  readonly threadTitle: string;
  readonly entry: SessionKnowledgeEntry;
}

export interface SessionCompactionThresholds {
  /** Active context tokens for gentle recommendation (2-step cache break-even ~165K). */
  readonly recommendTokens: number;
  /** Active context tokens for strict <=1/10 immediate cache-beating alert (~220K on Antigravity). */
  readonly criticalTokens: number;
  /** Context window fill % for recommendation. */
  readonly recommendPercent: number;
  /** Context window fill % for critical alert. */
  readonly criticalPercent: number;
  /** Visible conversation messages since last compaction when token telemetry is absent. */
  readonly recommendMessages: number;
  readonly criticalMessages: number;
  /** Model calls since last compaction. */
  readonly recommendCalls: number;
  readonly criticalCalls: number;
  /** Idle hours after which prompt cache is cold and resuming a medium session is expensive. */
  readonly staleHours: number;
  readonly staleTokens: number;
}

export const DEFAULT_SESSION_COMPACTION_THRESHOLDS: SessionCompactionThresholds = {
  recommendTokens: 165_000,
  criticalTokens: 220_000,
  recommendPercent: 45,
  criticalPercent: 65,
  recommendMessages: 24,
  criticalMessages: 48,
  recommendCalls: 30,
  criticalCalls: 60,
  staleHours: 6,
  staleTokens: 80_000,
};

export interface CompactionEconomics {
  /** Unavoidable provider system prompt + tool definitions floor S. */
  readonly systemFloorTokens: number;
  /** Hard token budget allocated to our compressed KB directory index K (<= 1,200 tokens). */
  readonly targetIndexBudgetTokens: number;
  /** Actual/projected injected KB index tokens K. */
  readonly postCompactionIndexTokens: number;
  /** Projected total Turn-1 fresh context B = S + K. */
  readonly postCompactionTotalTokens: number;
  /** Compression ratio B / C (<= 0.10 means strictly <= 1/10!). */
  readonly totalContextRatio: number;
  /** Compression factor C / B (e.g., 10.5 means compressed to 1/10.5). */
  readonly totalCompressionFactor: number;
  /** Pure history compression factor (C - S) / K (typically 100x-300x). */
  readonly historyCompressionFactor: number;
  /** True when 1.0 * B <= alpha * C (beats 0.1x warm cache IMMEDIATELY on Turn 1!). */
  readonly beatsCacheImmediately: boolean;
  /** Exact C threshold where B / C == 1/10 (cold-start Turn-1 break-even). */
  readonly strictOneTenthThresholdTokens: number;
  /** Steps needed for fresh-context compaction to beat staying on warm 0.1x cache. */
  readonly breakEvenSteps: number | null;
  /** True billed-cost savings % over the next 10 steps (including cold-start Turn 1). */
  readonly projected10StepBilledSavingPercent: number;
  /** Raw token volume savings % per warm step after compaction (1 - B/C). */
  readonly perStepVolumeSavingPercent: number;
}

export interface ThreadCompactionState {
  readonly lastCompactedAt: string | null;
  readonly lastCompactedMessageCount: number;
  readonly lastCompactedCallCount: number;
  readonly lastCompactedUsedTokens: number;
  readonly pendingIndexBootstrap: boolean;
  readonly dismissedUntilTokens: number | null;
  readonly dismissedUntilMessages: number | null;
}

export type SessionCompactionLevel = "none" | "recommend" | "critical";

export interface SessionCompactionAdvice {
  readonly level: SessionCompactionLevel;
  readonly activeUsedTokens: number;
  readonly maxContextTokens: number | null;
  readonly usedPercent: number | null;
  readonly messagesSinceCompact: number;
  readonly callsSinceCompact: number;
  readonly cacheReadSharePercent: number;
  readonly idleHours: number | null;
  readonly estimatedSavingPercent: number;
  readonly economics: CompactionEconomics;
  readonly reasons: ReadonlyArray<string>;
  readonly headline: string;
  readonly detail: string;
}

function formatTokensShort(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(2)}M`;
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}K`;
  return String(Math.max(0, Math.round(tokens)));
}

/**
 * Estimates LLM token count for mixed CJK + ASCII/code text.
 * CJK characters average ~1.4 chars/token; ASCII/code averages ~3.8 chars/token.
 */
export function estimateTokenCount(text: string): number {
  if (!text) return 0;
  let cjkCount = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3400 && code <= 0x4dbf) ||
      (code >= 0x3000 && code <= 0x303f) ||
      (code >= 0xff00 && code <= 0xffef)
    ) {
      cjkCount += 1;
    }
  }
  const nonCjkCount = text.length - cjkCount;
  return Math.ceil(cjkCount / 1.4 + nonCjkCount / 3.8);
}

export function resolveProviderSystemFloorTokens(driver?: string | null): number {
  if (!driver) return PROVIDER_SYSTEM_FLOOR_TOKENS.default!;
  const normalized = driver.trim();
  if (normalized in PROVIDER_SYSTEM_FLOOR_TOKENS) {
    return PROVIDER_SYSTEM_FLOOR_TOKENS[normalized]!;
  }
  const lower = normalized.toLowerCase();
  if (lower.includes("codex")) return PROVIDER_SYSTEM_FLOOR_TOKENS.codex!;
  if (lower.includes("antigravity") || lower.includes("gemini")) {
    return PROVIDER_SYSTEM_FLOOR_TOKENS.antigravity!;
  }
  if (lower.includes("claude")) return PROVIDER_SYSTEM_FLOOR_TOKENS.claudeAgent!;
  return PROVIDER_SYSTEM_FLOOR_TOKENS.default!;
}

/**
 * Computes the exact 1/10 cache-beating economics for compacting a session of size C.
 *
 * Comparing N future steps:
 * - Stay on warm cache (price alpha = 0.10): Cost_keep = N * alpha * C
 * - Compact via local Ollama ($0 cloud) + freshContext base B = S + K:
 *   Cost_compact = 1.0 * B + (N - 1) * alpha * B = B * (1 - alpha + alpha * N)
 *
 * Immediate Turn-1 (N = 1) win requires: B <= alpha * C  <=>  B / C <= 1/10.
 * Break-even steps: N_break = ceil(((1 - alpha) * B) / (alpha * (C - B))).
 */
export function computeCompactionEconomics(input: {
  readonly activeUsedTokens: number;
  readonly driver?: string | null | undefined;
  readonly actualIndexTokens?: number | null | undefined;
  readonly cacheReadMultiplier?: number | undefined;
}): CompactionEconomics {
  const alpha = input.cacheReadMultiplier ?? DEFAULT_CACHE_READ_MULTIPLIER;
  const systemFloorTokens = resolveProviderSystemFloorTokens(input.driver);
  const C = Math.max(0, Math.round(input.activeUsedTokens));

  // Hard KB index budget: <= 1% of C, bounded within [400, 1200] tokens
  const targetIndexBudgetTokens = Math.min(
    KB_INDEX_MAX_TOKENS,
    Math.max(KB_INDEX_MIN_TOKENS, Math.floor(C * 0.01)),
  );
  const postCompactionIndexTokens =
    typeof input.actualIndexTokens === "number" && input.actualIndexTokens > 0
      ? Math.min(KB_INDEX_MAX_TOKENS, Math.round(input.actualIndexTokens))
      : targetIndexBudgetTokens;

  const postCompactionTotalTokens = systemFloorTokens + postCompactionIndexTokens;
  const strictOneTenthThresholdTokens = Math.ceil(postCompactionTotalTokens / alpha);

  const totalContextRatio = C > 0 ? postCompactionTotalTokens / C : 1;
  const totalCompressionFactor =
    C > 0 && postCompactionTotalTokens > 0
      ? Math.round((C / postCompactionTotalTokens) * 10) / 10
      : 1;

  const pureHistoryTokens = Math.max(0, C - systemFloorTokens);
  const historyCompressionFactor =
    pureHistoryTokens > 0 && postCompactionIndexTokens > 0
      ? Math.round((pureHistoryTokens / postCompactionIndexTokens) * 10) / 10
      : 1;

  const beatsCacheImmediately = C >= strictOneTenthThresholdTokens;

  const breakEvenSteps =
    C > postCompactionTotalTokens
      ? Math.max(
          1,
          Math.ceil(
            ((1 - alpha) * postCompactionTotalTokens) /
              (alpha * (C - postCompactionTotalTokens)),
          ),
        )
      : null;

  const keep10Cost = 10 * alpha * C;
  const compact10Cost = postCompactionTotalTokens * (1 + 9 * alpha);
  const projected10StepBilledSavingPercent =
    keep10Cost > 0 && compact10Cost < keep10Cost
      ? Math.min(95, Math.round((1 - compact10Cost / keep10Cost) * 100))
      : 0;

  const perStepVolumeSavingPercent =
    C > postCompactionTotalTokens
      ? Math.min(96, Math.round((1 - postCompactionTotalTokens / C) * 100))
      : 0;

  return {
    systemFloorTokens,
    targetIndexBudgetTokens,
    postCompactionIndexTokens,
    postCompactionTotalTokens,
    totalContextRatio,
    totalCompressionFactor,
    historyCompressionFactor,
    beatsCacheImmediately,
    strictOneTenthThresholdTokens,
    breakEvenSteps,
    projected10StepBilledSavingPercent,
    perStepVolumeSavingPercent,
  };
}

export function evaluateSessionCompactionAdvice(input: {
  readonly contextWindow: ContextWindowSnapshot | null | undefined;
  readonly tokenSummary: SessionTokenUsageSummary | null | undefined;
  readonly visibleMessageCount: number;
  readonly driver?: string | null | undefined;
  readonly estimatedCharsSinceCompact?: number | undefined;
  readonly lastActivityAt?: string | null | undefined;
  readonly nowMs?: number | undefined;
  readonly compactionState?: ThreadCompactionState | null | undefined;
  readonly thresholds?: SessionCompactionThresholds | undefined;
}): SessionCompactionAdvice {
  const thresholds = input.thresholds ?? DEFAULT_SESSION_COMPACTION_THRESHOLDS;
  const state = input.compactionState ?? null;
  const nowMs = input.nowMs ?? Date.now();

  const messagesSinceCompact = Math.max(
    0,
    input.visibleMessageCount - (state?.lastCompactedMessageCount ?? 0),
  );
  const totalCalls = input.tokenSummary?.totals.callCount ?? 0;
  const callsSinceCompact = Math.max(0, totalCalls - (state?.lastCompactedCallCount ?? 0));

  const latestCall = input.tokenSummary?.calls[input.tokenSummary.calls.length - 1];
  const latestCallContextTokens = latestCall
    ? latestCall.inputTokens + latestCall.cachedInputTokens
    : 0;
  const estimatedFromChars =
    typeof input.estimatedCharsSinceCompact === "number" && input.estimatedCharsSinceCompact > 0
      ? Math.round(input.estimatedCharsSinceCompact / 3.2)
      : 0;

  const activeUsedTokens = Math.max(
    0,
    Math.round(
      input.contextWindow?.usedTokens && input.contextWindow.usedTokens > 0
        ? input.contextWindow.usedTokens
        : latestCallContextTokens > 0
          ? latestCallContextTokens
          : estimatedFromChars,
    ),
  );

  const maxContextTokens =
    input.contextWindow?.maxTokens && input.contextWindow.maxTokens > 0
      ? input.contextWindow.maxTokens
      : null;
  const usedPercent =
    input.contextWindow?.usedPercentage !== null &&
    input.contextWindow?.usedPercentage !== undefined &&
    Number.isFinite(input.contextWindow.usedPercentage)
      ? Math.round(Math.max(0, Math.min(100, input.contextWindow.usedPercentage)))
      : maxContextTokens !== null && activeUsedTokens > 0
        ? Math.round(Math.min(100, (activeUsedTokens / maxContextTokens) * 100))
        : null;

  const totalTok = input.tokenSummary?.totals.totalTokens ?? 0;
  const cachedTok = input.tokenSummary?.totals.cachedInputTokens ?? 0;
  const cacheReadSharePercent =
    totalTok > 0 ? Math.min(100, Math.round((cachedTok / totalTok) * 100)) : 0;

  const lastActivityMs = input.lastActivityAt ? Date.parse(input.lastActivityAt) : Number.NaN;
  const idleHours =
    Number.isFinite(lastActivityMs) && nowMs > lastActivityMs
      ? Math.round(((nowMs - lastActivityMs) / 3_600_000) * 10) / 10
      : null;

  const economics = computeCompactionEconomics({
    activeUsedTokens,
    driver: input.driver ?? latestCall?.driver ?? null,
  });

  const estimatedSavingPercent = economics.perStepVolumeSavingPercent;

  const baseResult = {
    activeUsedTokens,
    maxContextTokens,
    usedPercent,
    messagesSinceCompact,
    callsSinceCompact,
    cacheReadSharePercent,
    idleHours,
    estimatedSavingPercent,
    economics,
  };

  if (state?.pendingIndexBootstrap) {
    return {
      ...baseResult,
      level: "none",
      reasons: [],
      headline: "",
      detail: "",
    };
  }

  if (
    input.visibleMessageCount < 4 ||
    (state?.lastCompactedAt &&
      messagesSinceCompact < 4 &&
      activeUsedTokens < thresholds.recommendTokens)
  ) {
    return {
      ...baseResult,
      level: "none",
      reasons: [],
      headline: "",
      detail: "",
    };
  }

  const criticalReasons: string[] = [];
  const recommendReasons: string[] = [];

  if (economics.beatsCacheImmediately || activeUsedTokens >= thresholds.criticalTokens) {
    criticalReasons.push(
      economics.beatsCacheImmediately
        ? `已达 1/10 缓存优势线（${formatTokensShort(activeUsedTokens)} → 压缩后 ~${formatTokensShort(economics.postCompactionTotalTokens)} = 1/${economics.totalCompressionFactor}，冷启动第 1 步即比 0.1x Cache 更省）`
        : `活跃上下文已达 ${formatTokensShort(activeUsedTokens)} tokens（超过 ${formatTokensShort(thresholds.criticalTokens)} 红线）`,
    );
  } else if (activeUsedTokens >= thresholds.recommendTokens) {
    const breakEvenHint =
      economics.breakEvenSteps !== null
        ? `，压缩后 ~${formatTokensShort(economics.postCompactionTotalTokens)}（1/${economics.totalCompressionFactor}），后续 ≥${economics.breakEvenSteps} 步即比 0.1x Cache 更省`
        : "";
    recommendReasons.push(
      `活跃上下文已达 ${formatTokensShort(activeUsedTokens)} tokens${breakEvenHint}`,
    );
  }

  if (usedPercent !== null) {
    if (usedPercent >= thresholds.criticalPercent) {
      criticalReasons.push(`上下文窗口占用 ${usedPercent}%`);
    } else if (usedPercent >= thresholds.recommendPercent) {
      recommendReasons.push(`上下文窗口占用 ${usedPercent}%`);
    }
  }

  if (callsSinceCompact >= thresholds.criticalCalls) {
    criticalReasons.push(`距上次压缩已调用模型 ${callsSinceCompact} 次`);
  } else if (callsSinceCompact >= thresholds.recommendCalls) {
    recommendReasons.push(`距上次压缩已调用模型 ${callsSinceCompact} 次`);
  }

  if (messagesSinceCompact >= thresholds.criticalMessages) {
    criticalReasons.push(`未压缩对话已累计 ${messagesSinceCompact} 条`);
  } else if (messagesSinceCompact >= thresholds.recommendMessages) {
    recommendReasons.push(`未压缩对话已累计 ${messagesSinceCompact} 条`);
  }

  if (
    idleHours !== null &&
    idleHours >= thresholds.staleHours &&
    activeUsedTokens >= thresholds.staleTokens
  ) {
    recommendReasons.push(
      `老会话静置 ${idleHours.toFixed(1)}h 且上下文 ${formatTokensShort(activeUsedTokens)}（缓存已冷，压缩后首轮即省 ~${economics.perStepVolumeSavingPercent}%）`,
    );
  }

  let level: SessionCompactionLevel =
    criticalReasons.length > 0
      ? "critical"
      : recommendReasons.length > 0
        ? "recommend"
        : "none";

  if (level === "recommend" && state) {
    const snoozedByTokens =
      state.dismissedUntilTokens !== null && activeUsedTokens < state.dismissedUntilTokens;
    const snoozedByMessages =
      state.dismissedUntilMessages !== null && messagesSinceCompact < state.dismissedUntilMessages;
    if (snoozedByTokens || snoozedByMessages) {
      level = "none";
    }
  }

  const reasons = [...criticalReasons, ...recommendReasons];
  if (level === "none") {
    return {
      ...baseResult,
      level: "none",
      reasons: [],
      headline: "",
      detail: "",
    };
  }

  const headline =
    level === "critical"
      ? `上下文 ${formatTokensShort(activeUsedTokens)} 已超 1/10 缓存线（压缩后 ~${formatTokensShort(economics.postCompactionTotalTokens)}），强烈建议一键压缩`
      : `会话较长（${formatTokensShort(activeUsedTokens)}），一键压缩至 ~${formatTokensShort(economics.postCompactionTotalTokens)}（索引 ≤${formatTokensShort(economics.targetIndexBudgetTokens)}）`;

  const savingHint =
    economics.projected10StepBilledSavingPercent > 0
      ? ` · 后续 10 步实省计费 ~${economics.projected10StepBilledSavingPercent}%`
      : "";
  const detail = `${reasons.slice(0, 2).join("；")}${savingHint}`;

  return {
    ...baseResult,
    level,
    reasons,
    headline,
    detail,
  };
}

export function extractCompactableMessages(
  projection: SessionBriefProjection | null | undefined,
): ReadonlyArray<{ readonly id: string; readonly role: "user" | "assistant"; readonly text: string }> {
  if (!projection) return [];
  const out: Array<{
    readonly id: string;
    readonly role: "user" | "assistant";
    readonly text: string;
  }> = [];
  for (const message of projection.messages) {
    if (message.role !== "user" && message.role !== "assistant") continue;
    if (message.notification !== undefined || message.workflowScript === true) continue;
    const text = message.text.trim();
    if (!text) continue;
    out.push({ id: message.id, role: message.role, text });
  }
  return out;
}

export function extractWorkHighlightsForKb(
  projection: SessionBriefProjection | null | undefined,
): { readonly workHighlights: ReadonlyArray<string>; readonly pendingItems: ReadonlyArray<string> } {
  if (!projection) return { workHighlights: [], pendingItems: [] };
  const highlights: string[] = [];
  const seen = new Set<string>();
  for (const cp of projection.checkpoints.slice(-12)) {
    for (const file of cp.files) {
      const label = `变更文件 ${file.path} (+${file.additions}/-${file.deletions})`;
      if (!seen.has(label)) {
        seen.add(label);
        highlights.push(label);
      }
    }
  }
  for (const plan of projection.plans.slice(-4)) {
    if (plan.kind === "proposed_plan" && plan.markdown.trim().length > 0) {
      const line = plan.markdown
        .split("\n")
        .find((entry: string) => entry.trim().length > 0)
        ?.trim();
      if (line) highlights.push(`方案/计划：${line.slice(0, 120)}`);
    } else if (plan.kind === "todo_list" && plan.steps.length > 0) {
      const done = plan.steps.filter((step) => step.status === "completed").length;
      highlights.push(`任务进度：已完成 ${done}/${plan.steps.length} 步`);
    }
  }
  const pendingItems: string[] = [];
  for (const req of projection.runtimeRequests) {
    if (req.status === "pending") {
      pendingItems.push(`待处理请求 (${req.kind})`);
    }
  }
  return { workHighlights: highlights.slice(0, 20), pendingItems };
}

function resolvePrimaryFetchCredentials(targetUrl: string): RequestCredentials {
  if (typeof window === "undefined") return "omit";
  try {
    return new URL(targetUrl, window.location.origin).origin === window.location.origin
      ? "include"
      : "omit";
  } catch {
    return "omit";
  }
}

export async function compactSessionToKnowledgeBase(input: {
  readonly threadId: string;
  readonly threadTitle: string;
  readonly workspaceRoot?: string | null | undefined;
  readonly projection: SessionBriefProjection;
  readonly annotation?: SessionAnnotationRecord | null | undefined;
  readonly forkReason?: string | null | undefined;
  readonly ollamaUrl?: string | undefined;
  readonly model?: string | undefined;
  readonly usedTokensBefore?: number | undefined;
  readonly callCount?: number | undefined;
  readonly incrementalFromIndex?: number | undefined;
}): Promise<{
  readonly knowledgeBase: SessionKnowledgeBase;
  readonly run: SessionKnowledgeCompactionRun;
}> {
  const messages = extractCompactableMessages(input.projection).map((msg) => ({
    ...msg,
    text: msg.text.length > 2_400 ? `${msg.text.slice(0, 2_399)}…` : msg.text,
  }));
  const { workHighlights, pendingItems } = extractWorkHighlightsForKb(input.projection);
  const url = resolvePrimaryEnvironmentHttpUrl("/api/session-kb/compact");
  const response = await fetch(url, {
    method: "POST",
    credentials: resolvePrimaryFetchCredentials(url),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      threadId: input.threadId,
      threadTitle: input.threadTitle,
      workspaceRoot: input.workspaceRoot ?? undefined,
      ollamaUrl: input.ollamaUrl?.trim() || DEFAULT_LOCAL_OLLAMA_URL,
      model: input.model && input.model !== "auto" ? input.model : undefined,
      messages,
      workHighlights,
      pendingItems,
      annotationSummary: input.annotation?.summary,
      forkReason: input.forkReason ?? undefined,
      usedTokensBefore: input.usedTokensBefore,
      callCount: input.callCount,
      incrementalFromIndex: input.incrementalFromIndex,
    }),
  });
  const json = (await response.json()) as
    | {
        readonly ok: true;
        readonly knowledgeBase: SessionKnowledgeBase;
        readonly run: SessionKnowledgeCompactionRun;
      }
    | { readonly ok: false; readonly error?: string };
  if (!response.ok || !json.ok) {
    throw new Error(("error" in json && json.error) || `压缩知识库失败 (HTTP ${response.status})`);
  }
  return {
    knowledgeBase: json.knowledgeBase,
    run: json.run,
  };
}

export async function fetchThreadKnowledgeBase(
  threadId: string,
): Promise<SessionKnowledgeBase | null> {
  const url = new URL(resolvePrimaryEnvironmentHttpUrl("/api/session-kb/thread"));
  url.searchParams.set("threadId", threadId);
  const urlString = url.toString();
  const response = await fetch(urlString, {
    method: "GET",
    credentials: resolvePrimaryFetchCredentials(urlString),
  });
  if (!response.ok) return null;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return null;
  const json = (await response.json()) as {
    readonly ok: boolean;
    readonly knowledgeBase?: SessionKnowledgeBase | null;
  };
  return json.ok ? (json.knowledgeBase ?? null) : null;
}

export async function listSessionKnowledgeBases(): Promise<
  ReadonlyArray<SessionKnowledgeListItem>
> {
  const url = resolvePrimaryEnvironmentHttpUrl("/api/session-kb/list");
  const response = await fetch(url, {
    method: "GET",
    credentials: resolvePrimaryFetchCredentials(url),
  });
  if (!response.ok) return [];
  const json = (await response.json()) as {
    readonly ok: boolean;
    readonly items?: ReadonlyArray<SessionKnowledgeListItem>;
  };
  return json.ok ? (json.items ?? []) : [];
}

export async function searchSessionKnowledgeBase(input: {
  readonly query?: string | undefined;
  readonly category?: SessionKnowledgeCategory | "all" | undefined;
  readonly threadId?: string | undefined;
  readonly limit?: number | undefined;
}): Promise<ReadonlyArray<SessionKnowledgeSearchHit>> {
  const url = resolvePrimaryEnvironmentHttpUrl("/api/session-kb/search");
  const response = await fetch(url, {
    method: "POST",
    credentials: resolvePrimaryFetchCredentials(url),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!response.ok) return [];
  const json = (await response.json()) as {
    readonly ok: boolean;
    readonly hits?: ReadonlyArray<SessionKnowledgeSearchHit>;
  };
  return json.ok ? (json.hits ?? []) : [];
}

export async function deleteSessionKnowledgeEntry(
  threadId: string,
  entryId: string,
): Promise<SessionKnowledgeBase | null> {
  const url = resolvePrimaryEnvironmentHttpUrl("/api/session-kb/entry/delete");
  const response = await fetch(url, {
    method: "POST",
    credentials: resolvePrimaryFetchCredentials(url),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ threadId, entryId }),
  });
  if (!response.ok) return null;
  const json = (await response.json()) as {
    readonly ok: boolean;
    readonly knowledgeBase?: SessionKnowledgeBase | null;
  };
  return json.ok ? (json.knowledgeBase ?? null) : null;
}

const INDEX_CATEGORY_PRIORITY: ReadonlyArray<SessionKnowledgeCategory> = [
  "goal",
  "todo",
  "decision",
  "finding",
  "artifact",
  "architecture",
];

function clipInline(text: string, maxChars: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, maxChars - 1)}…`;
}

export interface FormattedKnowledgeIndex {
  readonly text: string;
  readonly estimatedTokens: number;
  readonly includedEntries: number;
  readonly totalEntries: number;
}

/**
 * Formats an ultra-compact KB directory index strictly bounded by `maxIndexTokens`
 * (default 1,200 tokens) so post-compaction base B = S + K beats 0.1x cache hits.
 */
export function formatKnowledgeIndexWithStats(
  kb: SessionKnowledgeBase,
  options?: { readonly maxIndexTokens?: number | undefined },
): FormattedKnowledgeIndex {
  const budgetTokens = Math.max(
    KB_INDEX_MIN_TOKENS,
    Math.min(KB_INDEX_MAX_TOKENS, options?.maxIndexTokens ?? KB_INDEX_MAX_TOKENS),
  );

  const headerLines = [
    "<session_knowledge_base_index>",
    `说明：历史长对话已压缩为分类知识库（当前为轻量新上下文，仅加载目录；需细节时直接 read_file 读取对应卡片）。`,
    `总索引：${kb.indexPath}`,
    `概览：${clipInline(kb.overview, 140)}`,
    `状态：${clipInline(kb.activeState, 120)}`,
  ];
  const footerLine = "</session_knowledge_base_index>";
  const reserveOverflowTokens = 28;

  const lines = [...headerLines];
  let usedTokens = estimateTokenCount(`${headerLines.join("\n")}\n${footerLine}`) + reserveOverflowTokens;
  let includedEntries = 0;

  for (const category of INDEX_CATEGORY_PRIORITY) {
    const items = kb.entries.filter((entry) => entry.category === category);
    if (items.length === 0) continue;
    const catHeader = `[${SESSION_KB_CATEGORY_LABELS[category]}]`;
    const catHeaderCost = estimateTokenCount(catHeader) + 2;
    const addedInCategory: string[] = [];

    for (const entry of items) {
      const line = `- (${entry.id}) ${clipInline(entry.title, 26)}：${clipInline(entry.summary, 46)} → ${entry.filePath}`;
      const lineCost = estimateTokenCount(line) + 2;
      const needed = (addedInCategory.length === 0 ? catHeaderCost : 0) + lineCost;
      if (usedTokens + needed > budgetTokens) {
        break;
      }
      if (addedInCategory.length === 0) {
        usedTokens += catHeaderCost;
      }
      addedInCategory.push(line);
      usedTokens += lineCost;
      includedEntries += 1;
    }

    if (addedInCategory.length > 0) {
      lines.push(catHeader, ...addedInCategory);
    }
  }

  const omitted = kb.entries.length - includedEntries;
  if (omitted > 0) {
    lines.push(`（其余 ${omitted} 条卡片详见总索引文件 ${kb.indexPath}，按需读取）`);
  }
  lines.push(footerLine);

  const text = lines.join("\n");
  return {
    text,
    estimatedTokens: estimateTokenCount(text),
    includedEntries,
    totalEntries: kb.entries.length,
  };
}

export function formatKnowledgeIndexForFreshTurn(
  kb: SessionKnowledgeBase,
  options?: { readonly maxIndexTokens?: number | undefined },
): string {
  return formatKnowledgeIndexWithStats(kb, options).text;
}

export function formatMountedKnowledgeEntries(refs: ReadonlyArray<MountedKnowledgeRef>): string {
  if (refs.length === 0) return "";
  const lines: string[] = [
    "<referenced_knowledge_entries>",
    "以下为用户从会话知识库按需加载的具体条目内容：",
  ];
  for (const ref of refs) {
    const { entry } = ref;
    lines.push(
      "",
      `### [${SESSION_KB_CATEGORY_LABELS[entry.category]}] ${entry.title} (${entry.id})`,
      `- 来源会话：${ref.threadTitle} (${ref.threadId})`,
      `- 条目文件：${entry.filePath}`,
      entry.content,
    );
    if (entry.files.length > 0) {
      lines.push(`- 关联文件：${entry.files.join(", ")}`);
    }
  }
  lines.push("</referenced_knowledge_entries>");
  return lines.join("\n");
}

const INLINE_KB_REF_REGEX = /@kb:([a-z]+-[a-f0-9]{6,12})/gi;

export function buildCompactedPromptWithKnowledge(input: {
  readonly userText: string;
  readonly includeKnowledgeIndex: boolean;
  readonly knowledgeBase: SessionKnowledgeBase | null;
  readonly mountedRefs: ReadonlyArray<MountedKnowledgeRef>;
  readonly allCachedKbs?: ReadonlyArray<SessionKnowledgeBase> | undefined;
  readonly maxIndexTokens?: number | undefined;
}): {
  readonly text: string;
  readonly injectedIndex: boolean;
  readonly injectedIndexTokens: number;
  readonly injectedEntryCount: number;
} {
  const blocks: string[] = [];
  let injectedIndex = false;
  let injectedIndexTokens = 0;

  if (
    input.includeKnowledgeIndex &&
    input.knowledgeBase &&
    input.knowledgeBase.entries.length > 0
  ) {
    const formatted = formatKnowledgeIndexWithStats(input.knowledgeBase, {
      maxIndexTokens: input.maxIndexTokens,
    });
    blocks.push(formatted.text);
    injectedIndex = true;
    injectedIndexTokens = formatted.estimatedTokens;
  }

  const dedupRefs = new Map<string, MountedKnowledgeRef>();
  for (const ref of input.mountedRefs) {
    dedupRefs.set(`${ref.threadId}:${ref.entry.id}`, ref);
  }

  const candidateKbs: SessionKnowledgeBase[] = [];
  if (input.knowledgeBase) candidateKbs.push(input.knowledgeBase);
  for (const kb of input.allCachedKbs ?? []) {
    if (!candidateKbs.some((item) => item.threadId === kb.threadId)) {
      candidateKbs.push(kb);
    }
  }

  for (const match of input.userText.matchAll(INLINE_KB_REF_REGEX)) {
    const entryId = match[1]?.toLowerCase();
    if (!entryId) continue;
    for (const kb of candidateKbs) {
      const found = kb.entries.find((entry) => entry.id.toLowerCase() === entryId);
      if (found) {
        dedupRefs.set(`${kb.threadId}:${found.id}`, {
          threadId: kb.threadId,
          threadTitle: kb.threadTitle,
          entry: found,
        });
        break;
      }
    }
  }

  const resolvedRefs = [...dedupRefs.values()];
  if (resolvedRefs.length > 0) {
    blocks.push(formatMountedKnowledgeEntries(resolvedRefs));
  }

  if (blocks.length === 0) {
    return {
      text: input.userText,
      injectedIndex: false,
      injectedIndexTokens: 0,
      injectedEntryCount: 0,
    };
  }

  return {
    text: `${blocks.join("\n\n")}\n\n${input.userText}`,
    injectedIndex,
    injectedIndexTokens,
    injectedEntryCount: resolvedRefs.length,
  };
}
