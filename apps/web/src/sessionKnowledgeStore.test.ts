import { describe, expect, it } from "vite-plus/test";

import type { SessionKnowledgeBase } from "./lib/sessionCompaction";
import { useSessionKnowledgeStore } from "./sessionKnowledgeStore";

const MOCK_KB: SessionKnowledgeBase = {
  threadId: "t-kb-1",
  threadTitle: "测试知识库",
  workspaceRoot: "/tmp/ws",
  indexPath: "/tmp/kb/t-kb-1/INDEX.md",
  updatedAt: "2026-11-30T13:40:00.000Z",
  overview: "测试概览",
  activeState: "等待继续",
  compactionCount: 1,
  lastCompactedMessageCount: 18,
  history: [],
  entries: [
    {
      id: "goal-00112233",
      category: "goal",
      title: "核心目标",
      summary: "实现一键压缩知识库",
      content: "详细内容",
      keywords: ["压缩"],
      files: [],
      sourceRange: "#1-#18",
      updatedAt: "2026-11-30T13:40:00.000Z",
      filePath: "/tmp/kb/t-kb-1/entries/goal-00112233.md",
    },
  ],
};

describe("sessionKnowledgeStore", () => {
  it("tracks compaction bootstrap arming, consumption, and mounted KB entries", () => {
    const store = useSessionKnowledgeStore.getState();
    store.markCompactionComplete({
      threadKey: "env:t-kb-1",
      kb: MOCK_KB,
      visibleMessageCount: 18,
      callCount: 25,
      usedTokensBefore: 185_000,
      armBootstrap: true,
    });

    expect(useSessionKnowledgeStore.getState().kbByThreadId["t-kb-1"]?.entries).toHaveLength(1);
    expect(
      useSessionKnowledgeStore.getState().compactionStateByThreadKey["env:t-kb-1"]
        ?.pendingIndexBootstrap,
    ).toBe(true);

    store.mountEntry("env:t-kb-1", {
      threadId: MOCK_KB.threadId,
      threadTitle: MOCK_KB.threadTitle,
      entry: MOCK_KB.entries[0]!,
    });
    expect(useSessionKnowledgeStore.getState().mountedRefsByThreadKey["env:t-kb-1"]).toHaveLength(1);

    store.consumePendingIndexBootstrap("env:t-kb-1");
    store.clearMountedEntries("env:t-kb-1");
    expect(
      useSessionKnowledgeStore.getState().compactionStateByThreadKey["env:t-kb-1"]
        ?.pendingIndexBootstrap,
    ).toBe(false);
    expect(useSessionKnowledgeStore.getState().mountedRefsByThreadKey["env:t-kb-1"]).toBeUndefined();
  });
});
