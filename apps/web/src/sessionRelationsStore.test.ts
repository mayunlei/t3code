import { EnvironmentId, ThreadId, type ScopedThreadRef } from "@t3tools/contracts";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { useSessionRelationsStore } from "./sessionRelationsStore";

const refA: ScopedThreadRef = {
  environmentId: EnvironmentId.make("env-1"),
  threadId: ThreadId.make("thread-a"),
};
const refB: ScopedThreadRef = {
  environmentId: EnvironmentId.make("env-1"),
  threadId: ThreadId.make("thread-b"),
};

describe("sessionRelationsStore", () => {
  beforeEach(() => {
    useSessionRelationsStore.setState({
      forkReasonByThreadKey: {},
      links: [],
    });
  });

  it("sets and clears fork reasons", () => {
    useSessionRelationsStore.getState().setForkReason(refB, "验证方案 B 的性能");
    expect(Object.values(useSessionRelationsStore.getState().forkReasonByThreadKey)).toEqual([
      "验证方案 B 的性能",
    ]);
    useSessionRelationsStore.getState().setForkReason(refB, "   ");
    expect(Object.keys(useSessionRelationsStore.getState().forkReasonByThreadKey)).toHaveLength(0);
  });

  it("adds, deduplicates, updates, and removes manual session links", () => {
    useSessionRelationsStore.getState().addLink({
      fromRef: refA,
      toRef: refB,
      kind: "parallel",
      note: "对比实现 A 和 B",
    });
    // Self-links ignored
    useSessionRelationsStore.getState().addLink({
      fromRef: refA,
      toRef: refA,
      kind: "related",
    });
    expect(useSessionRelationsStore.getState().links).toHaveLength(1);

    const id = useSessionRelationsStore.getState().links[0]!.id;
    useSessionRelationsStore.getState().updateLinkNote(id, "更新后的对比说明");
    expect(useSessionRelationsStore.getState().links[0]!.note).toBe("更新后的对比说明");

    useSessionRelationsStore.getState().removeLink(id);
    expect(useSessionRelationsStore.getState().links).toHaveLength(0);
  });
});
