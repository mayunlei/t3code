import { assert, describe, it } from "@effect/vitest";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts";

import { formatTokenCountCompact, summarizeSessionTokenUsage } from "./sessionTokenUsage";

function makeProjection(
  partial: Partial<OrchestrationV2ThreadProjection>,
): OrchestrationV2ThreadProjection {
  return {
    thread: {
      modelSelection: {
        providerInstanceId: "claude-default",
        model: "claude-sonnet-4-6",
      },
    },
    runs: [],
    attempts: [],
    nodes: [],
    subagents: [],
    providerSessions: [],
    providerThreads: [],
    providerTurns: [],
    runtimeRequests: [],
    messages: [],
    plans: [],
    turnItems: [],
    checkpointScopes: [],
    checkpoints: [],
    contextHandoffs: [],
    contextTransfers: [],
    visibleTurnItems: [],
    ...partial,
  } as unknown as OrchestrationV2ThreadProjection;
}

describe("summarizeSessionTokenUsage", () => {
  it("groups token consumption distinctly across multiple models and subagents in one session", () => {
    const projection = makeProjection({
      providerThreads: [
        { id: "pt-claude", driver: "claudeAgent", providerInstanceId: "claude-default", ownerNodeId: null },
        { id: "pt-codex", driver: "codex", providerInstanceId: "codex-default", ownerNodeId: null },
        { id: "pt-sub", driver: "claudeAgent", providerInstanceId: "claude-default", ownerNodeId: "node-sub" },
      ] as unknown as OrchestrationV2ThreadProjection["providerThreads"],
      runs: [
        {
          id: "run-1",
          providerInstanceId: "claude-default",
          modelSelection: { providerInstanceId: "claude-default", model: "claude-opus-4-6" },
        },
        {
          id: "run-2",
          providerInstanceId: "codex-default",
          modelSelection: { providerInstanceId: "codex-default", model: "gpt-5.4" },
        },
      ] as unknown as OrchestrationV2ThreadProjection["runs"],
      attempts: [
        { id: "att-1", runId: "run-1", providerInstanceId: "claude-default", providerThreadId: "pt-claude" },
        { id: "att-2", runId: "run-2", providerInstanceId: "codex-default", providerThreadId: "pt-codex" },
      ] as unknown as OrchestrationV2ThreadProjection["attempts"],
      nodes: [
        { id: "node-1", runId: "run-1", kind: "root_turn" },
        { id: "node-2", runId: "run-2", kind: "root_turn" },
        { id: "node-sub", runId: "run-1", kind: "subagent" },
      ] as unknown as OrchestrationV2ThreadProjection["nodes"],
      subagents: [
        {
          id: "node-sub",
          driver: "claudeAgent",
          providerInstanceId: "claude-default",
          providerThreadId: "pt-sub",
          executedModel: "claude-haiku-4-5",
        },
      ] as unknown as OrchestrationV2ThreadProjection["subagents"],
      providerTurns: [
        {
          id: "turn-1",
          providerThreadId: "pt-claude",
          nodeId: "node-1",
          runAttemptId: "att-1",
          ordinal: 1,
          status: "completed",
          model: "claude-opus-4-6",
          startedAt: null,
          completedAt: null,
          turnTokenUsage: {
            usageScope: "main_agent",
            usageStatus: "complete",
            inputTokens: 12_000,
            outputTokens: 3_000,
            cachedInputTokens: 8_000,
            cacheCreationTokens: 2_000,
            hasSubagents: true,
            models: ["claude-opus-4-6"],
          },
        },
        {
          id: "turn-2",
          providerThreadId: "pt-sub",
          nodeId: "node-sub",
          runAttemptId: null,
          ordinal: 2,
          status: "completed",
          startedAt: null,
          completedAt: null,
          turnTokenUsage: {
            usageScope: "main_agent",
            usageStatus: "complete",
            inputTokens: 4_000,
            outputTokens: 1_000,
            cachedInputTokens: 1_500,
            hasSubagents: false,
            models: ["claude-haiku-4-5"],
          },
        },
        {
          id: "turn-3",
          providerThreadId: "pt-codex",
          nodeId: "node-2",
          runAttemptId: "att-2",
          ordinal: 3,
          status: "completed",
          model: "gpt-5.4",
          startedAt: null,
          completedAt: null,
          turnTokenUsage: {
            usageScope: "main_agent",
            usageStatus: "complete",
            inputTokens: 20_000,
            outputTokens: 5_000,
            cachedInputTokens: 10_000,
            reasoningTokens: 2_500,
            hasSubagents: false,
            models: ["gpt-5.4"],
          },
        },
      ] as unknown as OrchestrationV2ThreadProjection["providerTurns"],
    });

    const summary = summarizeSessionTokenUsage(projection);

    assert.strictEqual(summary.totals.totalTokens, 45_000);
    assert.strictEqual(summary.totals.inputTokens, 36_000);
    assert.strictEqual(summary.totals.outputTokens, 9_000);
    assert.strictEqual(summary.totals.cachedInputTokens, 19_500);
    assert.strictEqual(summary.totals.cacheCreationTokens, 2_000);
    assert.strictEqual(summary.totals.reasoningTokens, 2_500);
    assert.strictEqual(summary.totals.callCount, 3);
    assert.strictEqual(summary.totals.modelCount, 3);
    assert.isFalse(summary.totals.hasEstimatedFallback);

    // Sorted by total tokens descending: gpt-5.4 (25k), claude-opus-4-6 (15k), claude-haiku-4-5 (5k)
    assert.deepStrictEqual(
      summary.byModel.map((m) => [m.model, m.providerLabel, m.totalTokens, m.calls, m.subagentCalls]),
      [
        ["gpt-5.4", "Codex", 25_000, 1, 0],
        ["claude-opus-4-6", "Claude", 15_000, 1, 0],
        ["claude-haiku-4-5", "Claude", 5_000, 1, 1],
      ],
    );
  });

  it("computes non-double-counted deltas when only tokenUsage snapshots exist", () => {
    const projection = makeProjection({
      providerThreads: [
        { id: "pt-1", driver: "codex", providerInstanceId: "codex-default", ownerNodeId: null },
      ] as unknown as OrchestrationV2ThreadProjection["providerThreads"],
      providerTurns: [
        {
          id: "t1",
          providerThreadId: "pt-1",
          nodeId: "n1",
          runAttemptId: null,
          ordinal: 1,
          status: "completed",
          model: "gpt-5.4",
          startedAt: null,
          completedAt: null,
          tokenUsage: { usedTokens: 10_000, inputTokens: 8_000, outputTokens: 2_000, updatedAt: "2026-11-30T00:00:00Z" },
        },
        {
          id: "t2",
          providerThreadId: "pt-1",
          nodeId: "n2",
          runAttemptId: null,
          ordinal: 2,
          status: "completed",
          model: "gpt-5.4",
          startedAt: null,
          completedAt: null,
          tokenUsage: { usedTokens: 16_000, inputTokens: 13_000, outputTokens: 3_000, updatedAt: "2026-11-30T00:01:00Z" },
        },
      ] as unknown as OrchestrationV2ThreadProjection["providerTurns"],
    });

    const summary = summarizeSessionTokenUsage(projection);
    assert.strictEqual(summary.totals.totalTokens, 16_000);
    assert.strictEqual(summary.totals.inputTokens, 13_000);
    assert.strictEqual(summary.totals.outputTokens, 3_000);
    assert.strictEqual(summary.byModel[0]?.calls, 2);
    assert.isTrue(summary.totals.hasEstimatedFallback);
  });

  it("formats compact token counts clearly", () => {
    assert.strictEqual(formatTokenCountCompact(850), "850");
    assert.strictEqual(formatTokenCountCompact(12_400), "12.4K");
    assert.strictEqual(formatTokenCountCompact(1_250_000), "1.25M");
  });
});
