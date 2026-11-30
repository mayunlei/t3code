import { describe, expect, it } from "vite-plus/test";

import {
  buildHeuristicSessionBrief,
  computeSessionBriefFingerprint,
  formatSessionBriefMarkdown,
  type SessionBriefProjection,
} from "./sessionBrief";

function makeProjection(): SessionBriefProjection {
  return {
    thread: {
      id: "thread-brief-1",
      title: "重构认证中间件",
    },
    runs: [{ id: "run-1" as never, status: "completed" }],
    messages: [
      {
        id: "m-1" as never,
        role: "user",
        text: "请把本地登录校验改成支持 OAuth PKCE 流程，并补充单测。",
        streaming: false,
      },
      {
        id: "m-2" as never,
        role: "assistant",
        text: "已完成 auth.ts 的 PKCE 校验改造和单测。\n你希望保留旧的 Cookie 兼容开关吗？",
        streaming: false,
      },
    ],
    runtimeRequests: [],
    plans: [
      {
        id: "plan-1" as never,
        threadId: "thread-brief-1" as never,
        runId: "run-1" as never,
        nodeId: "node-1" as never,
        status: "active",
        kind: "todo_list",
        steps: [
          { id: "s1" as never, text: "修改 auth.ts", status: "completed" },
          { id: "s2" as never, text: "验证回归测试", status: "pending" },
        ],
      },
    ],
    checkpoints: [
      {
        id: "cp-1" as never,
        status: "ready",
        files: [
          {
            path: "apps/server/src/auth.ts" as never,
            kind: "modified" as never,
            additions: 42 as never,
            deletions: 12 as never,
          },
        ],
      },
    ],
  };
}

describe("sessionBrief", () => {
  it("builds a complete 4-part heuristic brief from projection data", () => {
    const brief = buildHeuristicSessionBrief(makeProjection(), null, "从主线程分叉测试 PKCE");
    expect(brief.previousStatus).toContain("任务进度 1/2");
    expect(brief.previousStatus).toContain("从主线程分叉测试 PKCE");
    expect(brief.userQuestion).toContain("OAuth PKCE");
    expect(brief.outputs).toContain("auth.ts (+42/-12)");
    expect(brief.decisionsNeeded).toContain("保留旧的 Cookie 兼容开关");
  });

  it("prioritizes pending runtime requests in decisionsNeeded", () => {
    const projection: SessionBriefProjection = {
      ...makeProjection(),
      runtimeRequests: [
        {
          id: "req-1" as never,
          kind: "command",
          status: "pending",
        },
      ],
    };
    const brief = buildHeuristicSessionBrief(projection);
    expect(brief.previousStatus).toContain("等待你的审批或回复");
    expect(brief.decisionsNeeded).toContain("待审批");
  });

  it("changes fingerprint when conversation or fork reason changes", () => {
    const base = makeProjection();
    const fp1 = computeSessionBriefFingerprint(base, null, "");
    const fp2 = computeSessionBriefFingerprint(base, null, "补充 fork 原因");
    expect(fp1).not.toBe(fp2);
  });

  it("formats brief as readable markdown", () => {
    const md = formatSessionBriefMarkdown(buildHeuristicSessionBrief(makeProjection()), {
      threadTitle: "重构认证中间件",
      sourceLabel: "Ollama · qwen3:4b",
    });
    expect(md).toContain("# 会话速览（Brief） — 重构认证中间件");
    expect(md).toContain("**待我决策**");
  });
});
