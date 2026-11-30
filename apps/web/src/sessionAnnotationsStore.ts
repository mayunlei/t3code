import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { resolveStorage } from "./lib/storage";

export const SESSION_ANNOTATIONS_STORAGE_KEY = "t3code:session-annotations:v1";

export type SessionMarkerColor = "blue" | "emerald" | "amber" | "rose" | "purple" | "zinc";

export type SessionAnnotationKind = "note" | "milestone" | "todo" | "warning";

export interface SessionStatusPreset {
  readonly id: string;
  readonly label: string;
  readonly color: SessionMarkerColor;
}

export const SESSION_STATUS_PRESETS: readonly SessionStatusPreset[] = [
  { id: "in-progress", label: "进行中", color: "blue" },
  { id: "review", label: "待验证", color: "amber" },
  { id: "done", label: "已完成", color: "emerald" },
  { id: "important", label: "重要", color: "purple" },
  { id: "blocked", label: "阻塞", color: "rose" },
] as const;

export const SESSION_TAG_COLOR_OPTIONS: readonly SessionMarkerColor[] = [
  "blue",
  "emerald",
  "amber",
  "rose",
  "purple",
  "zinc",
] as const;

export interface SessionTag {
  readonly id: string;
  readonly label: string;
  readonly color: SessionMarkerColor;
}

export interface SessionAnnotationEntry {
  readonly id: string;
  readonly kind: SessionAnnotationKind;
  readonly content: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface SessionAnnotationRecord {
  readonly summary: string;
  readonly statusMarker: string | null;
  readonly tags: readonly SessionTag[];
  readonly entries: readonly SessionAnnotationEntry[];
  readonly updatedAt: string;
}

export const EMPTY_SESSION_ANNOTATION_RECORD: SessionAnnotationRecord = {
  summary: "",
  statusMarker: null,
  tags: [],
  entries: [],
  updatedAt: "",
};

let localIdCounter = 0;

function makeLocalId(prefix: string): string {
  localIdCounter += 1;
  const entropy = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${localIdCounter.toString(36)}_${entropy}`;
}

function isRecordEmpty(record: SessionAnnotationRecord): boolean {
  return (
    record.summary.trim().length === 0 &&
    record.statusMarker === null &&
    record.tags.length === 0 &&
    record.entries.length === 0
  );
}

export function hasSessionAnnotations(record: SessionAnnotationRecord | undefined): boolean {
  return record !== undefined && !isRecordEmpty(record);
}

export function resolveSessionStatusPreset(
  statusMarker: string | null | undefined,
): SessionStatusPreset | null {
  if (!statusMarker) return null;
  return (
    SESSION_STATUS_PRESETS.find((preset) => preset.id === statusMarker) ?? {
      id: statusMarker,
      label: statusMarker,
      color: "zinc",
    }
  );
}

export function formatSessionAnnotationsMarkdown(
  title: string,
  record: SessionAnnotationRecord,
): string {
  const lines: string[] = [`# ${title || "Session 标注"}`];
  const status = resolveSessionStatusPreset(record.statusMarker);
  if (status) {
    lines.push("", `- 状态标记：${status.label}`);
  }
  if (record.tags.length > 0) {
    lines.push(`- 标签：${record.tags.map((tag) => `\`${tag.label}\``).join(" ")}`);
  }
  if (record.summary.trim().length > 0) {
    lines.push("", "## 注释说明", "", record.summary.trim());
  }
  if (record.entries.length > 0) {
    const kindLabels: Record<SessionAnnotationKind, string> = {
      note: "注释",
      milestone: "节点",
      todo: "待办",
      warning: "注意",
    };
    lines.push("", "## 标注记录", "");
    for (const entry of record.entries) {
      lines.push(`- [${kindLabels[entry.kind]}] (${entry.createdAt}) ${entry.content}`);
    }
  }
  return lines.join("\n");
}

interface SessionAnnotationsStoreState {
  readonly byThreadKey: Readonly<Record<string, SessionAnnotationRecord>>;
  readonly setSummary: (threadRef: ScopedThreadRef, summary: string) => void;
  readonly setStatusMarker: (threadRef: ScopedThreadRef, statusMarker: string | null) => void;
  readonly addTag: (
    threadRef: ScopedThreadRef,
    label: string,
    color?: SessionMarkerColor,
  ) => void;
  readonly removeTag: (threadRef: ScopedThreadRef, tagId: string) => void;
  readonly addEntry: (
    threadRef: ScopedThreadRef,
    kind: SessionAnnotationKind,
    content: string,
  ) => void;
  readonly updateEntry: (
    threadRef: ScopedThreadRef,
    entryId: string,
    patch: { readonly content?: string; readonly kind?: SessionAnnotationKind },
  ) => void;
  readonly removeEntry: (threadRef: ScopedThreadRef, entryId: string) => void;
  readonly clearSession: (threadRef: ScopedThreadRef) => void;
}

function updateThreadRecord(
  byThreadKey: Readonly<Record<string, SessionAnnotationRecord>>,
  threadRef: ScopedThreadRef,
  updater: (current: SessionAnnotationRecord, nowIso: string) => SessionAnnotationRecord,
): Readonly<Record<string, SessionAnnotationRecord>> {
  const key = scopedThreadKey(threadRef);
  const current = byThreadKey[key] ?? EMPTY_SESSION_ANNOTATION_RECORD;
  const nowIso = new Date().toISOString();
  const next = updater(current, nowIso);
  if (isRecordEmpty(next)) {
    if (!(key in byThreadKey)) return byThreadKey;
    const { [key]: _removed, ...rest } = byThreadKey;
    return rest;
  }
  return { ...byThreadKey, [key]: { ...next, updatedAt: nowIso } };
}

export const useSessionAnnotationsStore = create<SessionAnnotationsStoreState>()(
  persist(
    (set) => ({
      byThreadKey: {},
      setSummary: (threadRef, summary) =>
        set((state) => ({
          byThreadKey: updateThreadRecord(state.byThreadKey, threadRef, (current) => ({
            ...current,
            summary,
          })),
        })),
      setStatusMarker: (threadRef, statusMarker) =>
        set((state) => ({
          byThreadKey: updateThreadRecord(state.byThreadKey, threadRef, (current) => ({
            ...current,
            statusMarker:
              statusMarker && current.statusMarker === statusMarker ? null : statusMarker,
          })),
        })),
      addTag: (threadRef, rawLabel, color = "blue") => {
        const label = rawLabel.trim();
        if (!label) return;
        set((state) => ({
          byThreadKey: updateThreadRecord(state.byThreadKey, threadRef, (current) => {
            if (current.tags.some((tag) => tag.label.toLowerCase() === label.toLowerCase())) {
              return current;
            }
            return {
              ...current,
              tags: [...current.tags, { id: makeLocalId("tag"), label, color }],
            };
          }),
        }));
      },
      removeTag: (threadRef, tagId) =>
        set((state) => ({
          byThreadKey: updateThreadRecord(state.byThreadKey, threadRef, (current) => ({
            ...current,
            tags: current.tags.filter((tag) => tag.id !== tagId),
          })),
        })),
      addEntry: (threadRef, kind, rawContent) => {
        const content = rawContent.trim();
        if (!content) return;
        set((state) => ({
          byThreadKey: updateThreadRecord(state.byThreadKey, threadRef, (current, nowIso) => ({
            ...current,
            entries: [
              {
                id: makeLocalId("note"),
                kind,
                content,
                createdAt: nowIso,
                updatedAt: nowIso,
              },
              ...current.entries,
            ],
          })),
        }));
      },
      updateEntry: (threadRef, entryId, patch) =>
        set((state) => ({
          byThreadKey: updateThreadRecord(state.byThreadKey, threadRef, (current, nowIso) => ({
            ...current,
            entries: current.entries.map((entry) => {
              if (entry.id !== entryId) return entry;
              const nextContent =
                patch.content !== undefined ? patch.content.trim() : entry.content;
              if (!nextContent) return entry;
              return {
                ...entry,
                kind: patch.kind ?? entry.kind,
                content: nextContent,
                updatedAt: nowIso,
              };
            }),
          })),
        })),
      removeEntry: (threadRef, entryId) =>
        set((state) => ({
          byThreadKey: updateThreadRecord(state.byThreadKey, threadRef, (current) => ({
            ...current,
            entries: current.entries.filter((entry) => entry.id !== entryId),
          })),
        })),
      clearSession: (threadRef) =>
        set((state) => {
          const key = scopedThreadKey(threadRef);
          if (!(key in state.byThreadKey)) return state;
          const { [key]: _removed, ...rest } = state.byThreadKey;
          return { byThreadKey: rest };
        }),
    }),
    {
      name: SESSION_ANNOTATIONS_STORAGE_KEY,
      version: 1,
      storage: createJSONStorage(() =>
        resolveStorage(typeof window !== "undefined" ? window.localStorage : undefined),
      ),
      partialize: (state) => ({ byThreadKey: state.byThreadKey }),
    },
  ),
);

export function selectSessionAnnotationRecord(
  byThreadKey: Readonly<Record<string, SessionAnnotationRecord>>,
  threadRef: ScopedThreadRef,
): SessionAnnotationRecord {
  return byThreadKey[scopedThreadKey(threadRef)] ?? EMPTY_SESSION_ANNOTATION_RECORD;
}
