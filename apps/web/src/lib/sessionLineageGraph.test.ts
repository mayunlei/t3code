import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { EnvironmentId, RunId, ThreadId, type ScopedThreadRef } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { buildSessionLineageView, type LineageThreadLike } from "./sessionLineageGraph";

const envId = EnvironmentId.make("env-1");
const now = DateTime.makeUnsafe("2026-11-30T11:00:00.000Z");

function makeThread(
  id: string,
  title: string,
  parentId: string | null = null,
  rootId = "root-1",
): LineageThreadLike {
  return {
    id: ThreadId.make(id),
    title,
    forkedFrom: parentId
      ? { type: "run", threadId: ThreadId.make(parentId), runId: RunId.make("run-1") }
      : null,
    lineage: {
      rootThreadId: ThreadId.make(rootId),
      parentThreadId: parentId ? ThreadId.make(parentId) : null,
      relationshipToParent: parentId ? "fork" : null,
    },
    archivedAt: null,
    updatedAt: now,
  };
}

describe("sessionLineageGraph", () => {
  it("builds full ancestor, sibling, and descendant family tree across multiple fork hops", () => {
    const root = makeThread("root-1", "架构调研主会话", null, "root-1");
    const branchA = makeThread("branch-a", "方案 A：SQLite", "root-1", "root-1");
    const branchB = makeThread("branch-b", "方案 B：DuckDB", "root-1", "root-1");
    const childA1 = makeThread("child-a1", "方案 A 压测", "branch-a", "root-1");
    const unrelated = makeThread("other-1", "无关会话", null, "other-1");

    const currentRef: ScopedThreadRef = {
      environmentId: envId,
      threadId: ThreadId.make("branch-a"),
    };
    const branchAKey = scopedThreadKey(currentRef);
    const otherRef: ScopedThreadRef = {
      environmentId: envId,
      threadId: ThreadId.make("other-1"),
    };

    const view = buildSessionLineageView({
      currentRef,
      environmentThreads: [root, branchA, branchB, childA1, unrelated],
      manualLinks: [
        {
          id: "rel-1",
          fromKey: branchAKey,
          toKey: scopedThreadKey(otherRef),
          kind: "depends_on",
          note: "需要复用的脚本",
          createdAt: "2026-11-30T11:00:00.000Z",
        },
      ],
      forkReasonByThreadKey: {
        [branchAKey]: "独立验证 SQLite 并发写性能",
      },
    });

    expect(view.rootThreadId).toBe(ThreadId.make("root-1"));
    expect(view.ancestors.map((n) => n.threadId)).toEqual([ThreadId.make("root-1")]);
    expect(view.siblingCount).toBe(1);
    expect(view.descendantCount).toBe(1);
    expect(view.treeNodes.map((n) => n.threadId)).toEqual([
      ThreadId.make("root-1"),
      ThreadId.make("branch-a"),
      ThreadId.make("child-a1"),
      ThreadId.make("branch-b"),
    ]);
    const currentNode = view.treeNodes.find((n) => n.isCurrent);
    expect(currentNode?.forkReason).toBe("独立验证 SQLite 并发写性能");
    expect(view.manualLinks).toHaveLength(1);
    expect(view.manualLinks[0]?.relationLabel).toBe("前置依赖");
    expect(view.totalRelatedCount).toBe(4);
  });
});
