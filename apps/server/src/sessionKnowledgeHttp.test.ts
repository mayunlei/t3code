import { describe, expect, it } from "vite-plus/test";

import {
  buildDistillChunkPrompt,
  buildHeuristicKnowledgeDistillation,
  chunkConversationMessages,
  mergeKnowledgeEntries,
  parseDistilledChunkJson,
  renderKnowledgeEntryMarkdown,
  renderKnowledgeIndexMarkdown,
  sanitizeThreadIdForPath,
  searchKnowledgeEntries,
  type SessionKnowledgeBase,
} from "./sessionKnowledgeHttp.ts";

describe("sessionKnowledgeHttp", () => {
  it("sanitizes thread ids safely against path traversal", () => {
    expect(sanitizeThreadIdForPath("thread-abc_123")).toBe("thread-abc_123");
    expect(sanitizeThreadIdForPath("../../etc/passwd")).not.toContain("/");
    expect(sanitizeThreadIdForPath("..")).toMatch(/^thread_/);
  });

  it("chunks long conversations cleanly while preserving ordinal ranges", () => {
    const messages = Array.from({ length: 12 }, (_, idx) => ({
      role: idx % 2 === 0 ? ("user" as const) : ("assistant" as const),
      text: `Message ${idx + 1}: ${"x".repeat(800)}`,
    }));
    const chunks = chunkConversationMessages(messages, 2_000, 10);
    expect(chunks.length).toBeGreaterThan(2);
    expect(chunks[0]?.startIndex).toBe(11);
    expect(chunks[chunks.length - 1]?.endIndex).toBe(22);
  });

  it("parses small-model JSON output wrapped in think tags and code fences", () => {
    const parsed = parseDistilledChunkJson(
      `
<think>categorizing turns</think>
\`\`\`json
{
  "overview": "正在排查 Token 消耗过高并设计知识库压缩方案",
  "activeState": "已确定 150K 阈值与本地 Ollama 蒸馏链路",
  "entries": [
    {
      "category": "决策",
      "title": "采用 150K 上下文作为压缩建议阈值",
      "summary": "基于近 14 天模拟可节省 63.2% Token",
      "content": "分析 apps/web/src/lib/sessionTokenUsage.ts 与历史采集数据后，决定在 150K 触发温和提示、250K 触发强烈建议。",
      "keywords": ["150K", "压缩阈值", "cache_read"],
      "files": ["apps/web/src/lib/sessionTokenUsage.ts"]
    },
    {
      "category": "todo",
      "title": "接入输入框按需挂载芯片",
      "summary": "允许用户在压缩后勾选特定卡片注入下条消息",
      "content": "需要在 ChatView.tsx 中增加已挂载知识卡片展示与移除按钮。",
      "keywords": ["按需加载", "UI"]
    }
  ]
}
\`\`\`
`,
      "#1-#10",
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.entries).toHaveLength(2);
    expect(parsed?.entries[0]?.category).toBe("decision");
    expect(parsed?.entries[0]?.files).toContain("apps/web/src/lib/sessionTokenUsage.ts");
    expect(parsed?.entries[1]?.category).toBe("todo");
  });

  it("merges and deduplicates knowledge entries across multiple compactions", () => {
    const first = mergeKnowledgeEntries(
      [],
      [
        {
          category: "decision",
          title: "使用本地 Ollama qwen3:4b 蒸馏",
          summary: "零额外云端 Token 成本",
          content: "优先调用本机 127.0.0.1:11434 上的 qwen3:4b 模型归类。",
          keywords: ["ollama", "qwen3:4b"],
          files: ["apps/server/src/sessionKnowledgeHttp.ts"],
          sourceRange: "#1-#10",
        },
      ],
      "2026-11-30T13:00:00.000Z",
      "/tmp/kb/entries",
    );
    expect(first.added).toBe(1);
    expect(first.updated).toBe(0);

    const second = mergeKnowledgeEntries(
      first.entries,
      [
        {
          category: "decision",
          title: "使用本地 Ollama qwen3:4b 蒸馏",
          summary: "支持自动降级到规则提取",
          content: "当本地 Ollama 未启动时，自动降级为确定性规则归类并保留所有条目。",
          keywords: ["fallback"],
          files: ["apps/server/src/localBriefHttp.ts"],
          sourceRange: "#11-#25",
        },
        {
          category: "artifact",
          title: "新增压缩提醒横幅组件",
          summary: "展示上下文占比和一键压缩按钮",
          content: "在 ComposerBannerStack 上方渲染阈值提醒与一键压缩入口。",
          keywords: ["banner"],
          files: ["apps/web/src/components/chat/ComposerCompactionBanner.tsx"],
          sourceRange: "#11-#25",
        },
      ],
      "2026-11-30T13:30:00.000Z",
      "/tmp/kb/entries",
    );
    expect(second.added).toBe(1);
    expect(second.updated).toBe(1);
    expect(second.entries).toHaveLength(2);
    const decision = second.entries.find((e) => e.category === "decision");
    expect(decision?.content).toContain("自动降级");
    expect(decision?.files).toContain("apps/server/src/localBriefHttp.ts");
    expect(decision?.keywords).toContain("fallback");
  });

  it("renders readable INDEX.md and entry Markdown and supports ranked on-demand search", () => {
    const merged = mergeKnowledgeEntries(
      [],
      [
        {
          category: "finding",
          title: "Codex 空轮询浪费 6000 万 Token",
          summary: "write_stdin 空输入轮询导致上下文反复重读",
          content: "在 agentloop_dev3 部署任务中出现 186 次 write_stdin 空轮询。",
          keywords: ["codex", "write_stdin", "轮询"],
          files: ["/Users/mayunlei/.codex/sessions/rollout.jsonl"],
          sourceRange: "#1-#8",
        },
        {
          category: "architecture",
          title: "freshContext 重置底层会话",
          summary: "通过 armFreshSession 释放旧 provider 上下文",
          content: "Orchestrator 收到 freshContext=true 后释放旧会话并启动轻量新会话。",
          keywords: ["freshContext", "orchestrator"],
          files: ["apps/web/src/components/chat/useComposerSend.ts"],
          sourceRange: "#9-#14",
        },
      ],
      "2026-11-30T13:20:00.000Z",
      "/tmp/kb/t1/entries",
    );

    const kb: SessionKnowledgeBase = {
      threadId: "t1",
      threadTitle: "Token 优化",
      workspaceRoot: "/Users/mayunlei/Program/tools/t3code",
      indexPath: "/tmp/kb/t1/INDEX.md",
      updatedAt: "2026-11-30T13:20:00.000Z",
      overview: "完成 Token 消耗定位与知识库压缩设计",
      activeState: "正在开发服务端与前端",
      compactionCount: 1,
      lastCompactedMessageCount: 14,
      history: [],
      entries: merged.entries,
    };

    const indexMd = renderKnowledgeIndexMarkdown(kb);
    expect(indexMd).toContain("会话知识库索引");
    expect(indexMd).toContain("/tmp/kb/t1/entries/");

    const entryMd = renderKnowledgeEntryMarkdown(kb.entries[0]!, kb);
    expect(entryMd).toContain("category:");
    expect(entryMd).toContain("详细内容");

    const hits = searchKnowledgeEntries([kb], { query: "write_stdin 轮询" });
    expect(hits).toHaveLength(1);
    expect(hits[0]?.entry.category).toBe("finding");
  });

  it("builds deterministic heuristic fallback and chunk prompt cleanly", () => {
    const req = {
      threadId: "t-fallback",
      threadTitle: "修复内存占用",
      messages: [
        { role: "user" as const, text: "请排查 apps/web/src/components/ChatView.tsx 内存泄露" },
        { role: "assistant" as const, text: "已定位是事件监听器未清理，准备修改。" },
      ],
      workHighlights: ["修改 apps/web/src/components/ChatView.tsx"],
      pendingItems: ["待验证：重启桌面版后观察内存曲线"],
    };
    const distilled = buildHeuristicKnowledgeDistillation(req);
    expect(distilled.entries.length).toBeGreaterThanOrEqual(3);
    expect(distilled.entries.some((e) => e.category === "goal")).toBe(true);
    expect(distilled.entries.some((e) => e.category === "todo")).toBe(true);

    const chunks = chunkConversationMessages(req.messages);
    const prompt = buildDistillChunkPrompt({
      threadTitle: req.threadTitle,
      workspaceRoot: null,
      chunk: chunks[0]!,
      workHighlights: req.workHighlights,
      pendingItems: req.pendingItems,
    });
    expect(prompt.user).toContain("修复内存占用");
    expect(prompt.user).toContain("ChatView.tsx");
  });
});
