import { assert, beforeEach, describe, it } from "@effect/vitest";
import { EnvironmentId, ThreadId, type ScopedThreadRef } from "@t3tools/contracts";

import {
  formatSessionAnnotationsMarkdown,
  selectSessionAnnotationRecord,
  useSessionAnnotationsStore,
} from "./sessionAnnotationsStore";

const THREAD_A: ScopedThreadRef = {
  environmentId: EnvironmentId.make("env-1"),
  threadId: ThreadId.make("thread-a"),
};

const THREAD_B: ScopedThreadRef = {
  environmentId: EnvironmentId.make("env-1"),
  threadId: ThreadId.make("thread-b"),
};

describe("sessionAnnotationsStore", () => {
  beforeEach(() => {
    useSessionAnnotationsStore.setState({ byThreadKey: {} });
  });

  it("isolates status markers, tags, summaries, and entries per session", () => {
    const store = useSessionAnnotationsStore.getState();
    store.setStatusMarker(THREAD_A, "in-progress");
    store.addTag(THREAD_A, "性能优化", "emerald");
    store.addTag(THREAD_A, "性能优化", "rose"); // case-insensitive dedupe
    store.setSummary(THREAD_A, "排查深色模式文字亮度与右键面板");
    store.addEntry(THREAD_A, "milestone", "完成首轮基准采集");
    store.addEntry(THREAD_A, "todo", "补齐回归测试");

    const recordA = selectSessionAnnotationRecord(
      useSessionAnnotationsStore.getState().byThreadKey,
      THREAD_A,
    );
    const recordB = selectSessionAnnotationRecord(
      useSessionAnnotationsStore.getState().byThreadKey,
      THREAD_B,
    );

    assert.strictEqual(recordA.statusMarker, "in-progress");
    assert.strictEqual(recordA.tags.length, 1);
    assert.strictEqual(recordA.tags[0]?.label, "性能优化");
    assert.strictEqual(recordA.summary, "排查深色模式文字亮度与右键面板");
    assert.strictEqual(recordA.entries.length, 2);
    assert.strictEqual(recordA.entries[0]?.kind, "todo");

    assert.isNull(recordB.statusMarker);
    assert.strictEqual(recordB.tags.length, 0);
    assert.strictEqual(recordB.entries.length, 0);
  });

  it("toggles status marker off, edits/removes entries, and cleans up empty sessions", () => {
    const store = useSessionAnnotationsStore.getState();
    store.setStatusMarker(THREAD_A, "review");
    store.setStatusMarker(THREAD_A, "review");
    assert.isNull(
      selectSessionAnnotationRecord(useSessionAnnotationsStore.getState().byThreadKey, THREAD_A)
        .statusMarker,
    );

    store.addEntry(THREAD_A, "note", "初始说明");
    const entryId = selectSessionAnnotationRecord(
      useSessionAnnotationsStore.getState().byThreadKey,
      THREAD_A,
    ).entries[0]!.id;

    store.updateEntry(THREAD_A, entryId, { content: "更新后的说明", kind: "warning" });
    const updated = selectSessionAnnotationRecord(
      useSessionAnnotationsStore.getState().byThreadKey,
      THREAD_A,
    );
    assert.strictEqual(updated.entries[0]?.content, "更新后的说明");
    assert.strictEqual(updated.entries[0]?.kind, "warning");

    const md = formatSessionAnnotationsMarkdown("示例会话", updated);
    assert.include(md, "# 示例会话");
    assert.include(md, "[注意]");
    assert.include(md, "更新后的说明");

    store.removeEntry(THREAD_A, entryId);
    assert.deepStrictEqual(useSessionAnnotationsStore.getState().byThreadKey, {});
  });
});
