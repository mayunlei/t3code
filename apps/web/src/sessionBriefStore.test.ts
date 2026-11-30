import { EnvironmentId, ThreadId, type ScopedThreadRef } from "@t3tools/contracts";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { useSessionBriefStore } from "./sessionBriefStore";

const refA: ScopedThreadRef = {
  environmentId: EnvironmentId.make("env-1"),
  threadId: ThreadId.make("thread-a"),
};

describe("sessionBriefStore", () => {
  beforeEach(() => {
    useSessionBriefStore.setState({
      briefsByThreadKey: {},
      collapsedByThreadKey: {},
      showBannerOnSwitch: true,
      autoGenerateWithOllama: true,
      selectedModel: "auto",
      ollamaUrl: "http://127.0.0.1:11434",
    });
  });

  it("stores, reads, and clears cached briefs per thread", () => {
    useSessionBriefStore.getState().setStoredBrief(refA, {
      brief: {
        oneLiner: "测试摘要",
        previousStatus: "已完成",
        userQuestion: "测试问题",
        outputs: "测试产出",
        decisionsNeeded: "无需决策",
      },
      source: "ollama",
      model: "qwen3:4b",
      fingerprint: "fp-1",
      generatedAt: "2026-11-30T11:00:00.000Z",
    });

    const entries = Object.values(useSessionBriefStore.getState().briefsByThreadKey);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.model).toBe("qwen3:4b");

    useSessionBriefStore.getState().clearStoredBrief(refA);
    expect(Object.keys(useSessionBriefStore.getState().briefsByThreadKey)).toHaveLength(0);
  });

  it("tracks model preference and collapse state", () => {
    useSessionBriefStore.getState().setSelectedModel("qwen3.5:9b");
    useSessionBriefStore.getState().setBannerCollapsed(refA, true);
    expect(useSessionBriefStore.getState().selectedModel).toBe("qwen3.5:9b");
    expect(Object.values(useSessionBriefStore.getState().collapsedByThreadKey)).toEqual([true]);
  });
});
