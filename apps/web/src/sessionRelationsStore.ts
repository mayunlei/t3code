import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { resolveStorage } from "./lib/storage";

export const SESSION_RELATIONS_STORAGE_KEY = "t3code:session-relations:v1";

export type SessionRelationKind = "fork_of" | "depends_on" | "follow_up" | "parallel" | "related";

export const SESSION_RELATION_META: Readonly<
  Record<
    SessionRelationKind,
    {
      readonly forwardLabel: string;
      readonly inverseLabel: string;
      readonly badgeClass: string;
    }
  >
> = {
  fork_of: {
    forwardLabel: "派生自 (Fork)",
    inverseLabel: "派生出分支",
    badgeClass: "border-violet-500/40 bg-violet-500/15 text-violet-200 light:text-violet-700",
  },
  depends_on: {
    forwardLabel: "前置依赖",
    inverseLabel: "被其依赖",
    badgeClass: "border-amber-500/40 bg-amber-500/15 text-amber-200 light:text-amber-800",
  },
  follow_up: {
    forwardLabel: "后续跟进",
    inverseLabel: "前序来源",
    badgeClass: "border-sky-500/40 bg-sky-500/15 text-sky-200 light:text-sky-800",
  },
  parallel: {
    forwardLabel: "并行对比",
    inverseLabel: "并行对比",
    badgeClass: "border-emerald-500/40 bg-emerald-500/15 text-emerald-200 light:text-emerald-800",
  },
  related: {
    forwardLabel: "相关参考",
    inverseLabel: "相关参考",
    badgeClass: "border-border bg-muted/60 text-foreground",
  },
};

export interface SessionRelationLink {
  readonly id: string;
  readonly fromKey: string;
  readonly toKey: string;
  readonly kind: SessionRelationKind;
  readonly note: string;
  readonly createdAt: string;
}

export interface SessionRelationsState {
  readonly forkReasonByThreadKey: Record<string, string>;
  readonly links: ReadonlyArray<SessionRelationLink>;
  readonly setForkReason: (threadRef: ScopedThreadRef, reason: string) => void;
  readonly addLink: (input: {
    readonly fromRef: ScopedThreadRef;
    readonly toRef: ScopedThreadRef;
    readonly kind: SessionRelationKind;
    readonly note?: string | undefined;
  }) => void;
  readonly updateLinkNote: (linkId: string, note: string) => void;
  readonly removeLink: (linkId: string) => void;
}

let relationIdCounter = 0;

function createRelationId(): string {
  relationIdCounter += 1;
  return `rel-${Date.now().toString(36)}-${relationIdCounter.toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export const useSessionRelationsStore = create<SessionRelationsState>()(
  persist(
    (set) => ({
      forkReasonByThreadKey: {},
      links: [],

      setForkReason: (threadRef, reason) => {
        const key = scopedThreadKey(threadRef);
        const trimmed = reason.trim();
        set((state) => {
          const next = { ...state.forkReasonByThreadKey };
          if (trimmed.length === 0) {
            delete next[key];
          } else {
            next[key] = trimmed;
          }
          return { forkReasonByThreadKey: next };
        });
      },

      addLink: ({ fromRef, toRef, kind, note }) => {
        const fromKey = scopedThreadKey(fromRef);
        const toKey = scopedThreadKey(toRef);
        if (fromKey === toKey) return;
        const trimmedNote = (note ?? "").trim();
        set((state) => {
          const existingIndex = state.links.findIndex(
            (link) => link.fromKey === fromKey && link.toKey === toKey && link.kind === kind,
          );
          if (existingIndex >= 0) {
            const updated = [...state.links];
            updated[existingIndex] = {
              ...updated[existingIndex]!,
              note: trimmedNote || updated[existingIndex]!.note,
            };
            return { links: updated };
          }
          return {
            links: [
              {
                id: createRelationId(),
                fromKey,
                toKey,
                kind,
                note: trimmedNote,
                createdAt: new Date().toISOString(),
              },
              ...state.links,
            ],
          };
        });
      },

      updateLinkNote: (linkId, note) => {
        const trimmed = note.trim();
        set((state) => ({
          links: state.links.map((link) =>
            link.id === linkId ? { ...link, note: trimmed } : link,
          ),
        }));
      },

      removeLink: (linkId) => {
        set((state) => ({
          links: state.links.filter((link) => link.id !== linkId),
        }));
      },
    }),
    {
      name: SESSION_RELATIONS_STORAGE_KEY,
      version: 1,
      storage: createJSONStorage(() =>
        resolveStorage(typeof window !== "undefined" ? window.localStorage : undefined),
      ),
    },
  ),
);
