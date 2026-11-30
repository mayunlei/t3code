import { describe, expect, it } from "vite-plus/test";
import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";

import {
  buildCompactedPromptWithKnowledge,
  computeCompactionEconomics,
  DEFAULT_SESSION_COMPACTION_THRESHOLDS,
  evaluateSessionCompactionAdvice,
  formatKnowledgeIndexWithStats,
  KB_INDEX_MAX_TOKENS,
  type SessionKnowledgeBase,
  type ThreadCompactionState,
} from "./sessionCompaction";

function makeCtx(
  usedTokens: number,
  maxTokens = 400_000,
  updatedAt = "2026-11-30T13:00:00.000Z",
): ContextWindowSnapshot {
  const usedPercentage = Math.round((usedTokens / maxTokens) * 100);
  return {
    usedTokens,
    maxTokens,
    remainingTokens: Math.max(0, maxTokens - usedTokens),
    usedPercentage,
    remainingPercentage: Math.max(0, 100 - usedPercentage),
    updatedAt,
  };
}

const SAMPLE_KB: SessionKnowledgeBase = {
  threadId: "thread-1",
  threadTitle: "Token 优化改造",
  workspaceRoot: "/Users/mayunlei/Program/tools/t3code",
  indexPath: "/tmp/t3/session-kb/thread-1/INDEX.md",
  updatedAt: "2026-11-30T13:30:00.000Z",
  overview: "已完成 14 天 Token 分析并设计知识库压缩方案",
  activeState: "正在开发 UI 横幅与按需加载面板",
  compactionCount: 1,
  lastCompactedMessageCount: 28,
  history: [],
  entries: [
    {
      id: "decision-11223344",
      category: "decision",
      title: "采用 1/10 缓存优势线控制压缩预算",
      summary: "压缩后新上下文 B <= C/10 时冷启动第 1 步即比 0.1x Cache 更省",
      content: "根据近 14 天 69.25 亿 Token 实测，Antigravity 系统底噪 20.5K、Codex 28.4K。",
      keywords: ["1/10", "阈值"],
      files: ["apps/web/src/lib/sessionCompaction.ts"],
      sourceRange: "#1-#28",
      updatedAt: "2026-11-30T13:30:00.000Z",
      filePath: "/tmp/t3/session-kb/thread-1/entries/decision-11223344.md",
    },
    {
      id: "todo-aabbccdd",
      category: "todo",
      title: "补充端到端验证测试",
      summary: "运行 vitest 与 typecheck 确保零报错",
      content: "运行服务端和前端单元测试以及类型检查。",
      keywords: ["test", "vitest"],
      files: [],
      sourceRange: "#1-#28",
      updatedAt: "2026-11-30T13:30:00.000Z",
      filePath: "/tmp/t3/session-kb/thread-1/entries/todo-aabbccdd.md",
    },
  ],
};

describe("sessionCompaction", () => {
  it("computes exact 1/10 cache-beating economics for Antigravity and Codex", () => {
    // Antigravity floor = 20.5K, index <= 1.2K -> B = 21.7K -> strict 1/10 at 217K
    const agy220 = computeCompactionEconomics({
      activeUsedTokens: 220_000,
      driver: "antigravity",
    });
    expect(agy220.postCompactionIndexTokens).toBeLessThanOrEqual(KB_INDEX_MAX_TOKENS);
    expect(agy220.beatsCacheImmediately).toBe(true);
    expect(agy220.totalContextRatio).toBeLessThanOrEqual(0.1);
    expect(agy220.breakEvenSteps).toBe(1);
    expect(agy220.projected10StepBilledSavingPercent).toBeGreaterThanOrEqual(80);

    // At 165K on Antigravity, breaks even in 2 steps against 0.1x cache
    const agy165 = computeCompactionEconomics({
      activeUsedTokens: 165_000,
      driver: "antigravity",
    });
    expect(agy165.beatsCacheImmediately).toBe(false);
    expect(agy165.breakEvenSteps).toBe(2);

    // Codex floor = 28K, index <= 1.2K -> B = 29.2K -> strict 1/10 at 292K
    const codex300 = computeCompactionEconomics({
      activeUsedTokens: 300_000,
      driver: "codex",
    });
    expect(codex300.beatsCacheImmediately).toBe(true);
    expect(codex300.totalContextRatio).toBeLessThanOrEqual(0.1);
  });

  it("hard-caps injected KB index strictly within 1,200 tokens even with 40+ entries", () => {
    const hugeKb: SessionKnowledgeBase = {
      ...SAMPLE_KB,
      entries: Array.from({ length: 45 }, (_, idx) => ({
        id: `finding-${String(idx).padStart(8, "0")}`,
        category: "finding" as const,
        title: `排查发现条目编号 ${idx + 1} 关于长上下文缓存重读放大问题`,
        summary: `详细描述第 ${idx + 1} 项发现的根因、实测数据以及对应源码文件和优化方向`,
        content: "详细正文 ".repeat(60),
        keywords: ["cache", "token"],
        files: [`/Users/mayunlei/Program/tools/t3code/apps/web/src/file_${idx}.ts`],
        sourceRange: `#${idx + 1}`,
        updatedAt: "2026-11-30T13:30:00.000Z",
        filePath: `/Users/mayunlei/.t3/userdata/session-kb/thread-1/entries/finding-${String(idx).padStart(8, "0")}.md`,
      })),
    };
    const formatted = formatKnowledgeIndexWithStats(hugeKb, { maxIndexTokens: 1_200 });
    expect(formatted.estimatedTokens).toBeLessThanOrEqual(1_200);
    expect(formatted.includedEntries).toBeGreaterThan(5);
    expect(formatted.includedEntries).toBeLessThan(45);
    expect(formatted.text).toContain("详见总索引文件");
  });

  it("recommends compaction at 165K tokens and escalates to critical at 220K (strict 1/10 line)", () => {
    const low = evaluateSessionCompactionAdvice({
      contextWindow: makeCtx(60_000),
      tokenSummary: null,
      visibleMessageCount: 10,
      driver: "antigravity",
    });
    expect(low.level).toBe("none");

    const warn = evaluateSessionCompactionAdvice({
      contextWindow: makeCtx(170_000),
      tokenSummary: null,
      visibleMessageCount: 14,
      driver: "antigravity",
    });
    expect(warn.level).toBe("recommend");
    expect(warn.economics.breakEvenSteps).toBeLessThanOrEqual(2);

    const crit = evaluateSessionCompactionAdvice({
      contextWindow: makeCtx(225_000),
      tokenSummary: null,
      visibleMessageCount: 20,
      driver: "antigravity",
    });
    expect(crit.level).toBe("critical");
    expect(crit.economics.beatsCacheImmediately).toBe(true);
  });

  it("warns on stale multi-hour old sessions with >=80K context whose cache went cold", () => {
    const advice = evaluateSessionCompactionAdvice({
      contextWindow: makeCtx(95_000, 400_000, "2026-11-30T02:00:00.000Z"),
      tokenSummary: null,
      visibleMessageCount: 12,
      lastActivityAt: "2026-11-30T02:00:00.000Z",
      nowMs: Date.parse("2026-11-30T13:00:00.000Z"),
    });
    expect(advice.level).toBe("recommend");
    expect(advice.reasons.some((r) => r.includes("老会话静置"))).toBe(true);
  });

  it("suppresses warning when fresh KB bootstrap is armed or snoozed, but escalates on critical", () => {
    const armed: ThreadCompactionState = {
      lastCompactedAt: "2026-11-30T13:30:00.000Z",
      lastCompactedMessageCount: 28,
      lastCompactedCallCount: 40,
      lastCompactedUsedTokens: 190_000,
      pendingIndexBootstrap: true,
      dismissedUntilTokens: null,
      dismissedUntilMessages: null,
    };
    expect(
      evaluateSessionCompactionAdvice({
        contextWindow: makeCtx(290_000, 400_000, "2026-11-30T13:30:00.000Z"),
        tokenSummary: null,
        visibleMessageCount: 28,
        compactionState: armed,
      }).level,
    ).toBe("none");

    const snoozed: ThreadCompactionState = {
      ...armed,
      pendingIndexBootstrap: false,
      dismissedUntilTokens: 210_000,
      dismissedUntilMessages: 36,
    };
    expect(
      evaluateSessionCompactionAdvice({
        contextWindow: makeCtx(175_000, 400_000, "2026-11-30T13:30:00.000Z"),
        tokenSummary: null,
        visibleMessageCount: 34,
        compactionState: snoozed,
        thresholds: DEFAULT_SESSION_COMPACTION_THRESHOLDS,
      }).level,
    ).toBe("none");

    expect(
      evaluateSessionCompactionAdvice({
        contextWindow: makeCtx(235_000, 400_000, "2026-11-30T13:30:00.000Z"),
        tokenSummary: null,
        visibleMessageCount: 34,
        compactionState: snoozed,
      }).level,
    ).toBe("critical");
  });

  it("injects bounded KB index on fresh compacted turn and expands mounted + @kb entries on demand", () => {
    const result = buildCompactedPromptWithKnowledge({
      userText: "请按 @kb:todo-aabbccdd 开始验证",
      includeKnowledgeIndex: true,
      knowledgeBase: SAMPLE_KB,
      mountedRefs: [
        {
          threadId: SAMPLE_KB.threadId,
          threadTitle: SAMPLE_KB.threadTitle,
          entry: SAMPLE_KB.entries[0]!,
        },
      ],
    });
    expect(result.injectedIndex).toBe(true);
    expect(result.injectedIndexTokens).toBeLessThanOrEqual(KB_INDEX_MAX_TOKENS);
    expect(result.injectedEntryCount).toBe(2);
    expect(result.text).toContain("<session_knowledge_base_index>");
    expect(result.text).toContain(SAMPLE_KB.indexPath);
    expect(result.text).toContain("<referenced_knowledge_entries>");
  });
});
