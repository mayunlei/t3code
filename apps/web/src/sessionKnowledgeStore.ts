import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import {
  DEFAULT_SESSION_COMPACTION_THRESHOLDS,
  type MountedKnowledgeRef,
  type SessionCompactionThresholds,
  type SessionKnowledgeBase,
  type ThreadCompactionState,
} from "./lib/sessionCompaction";
import { resolveStorage } from "./lib/storage";

export const SESSION_KNOWLEDGE_STORAGE_KEY = "t3code:session-knowledge:v1";

export interface CompactingProgress {
  readonly startedAt: number;
  readonly model: string | null;
}

export interface SessionKnowledgeStoreState {
  readonly kbByThreadId: Record<string, SessionKnowledgeBase>;
  readonly compactionStateByThreadKey: Record<string, ThreadCompactionState>;
  readonly mountedRefsByThreadKey: Record<string, ReadonlyArray<MountedKnowledgeRef>>;
  readonly compactingByThreadKey: Record<string, CompactingProgress>;
  readonly thresholds: SessionCompactionThresholds;
  readonly selectedModel: string; // "auto" | "local-only" | "<ollama-model>"
  readonly setKnowledgeBase: (kb: SessionKnowledgeBase) => void;
  readonly markCompactionComplete: (input: {
    readonly threadKey: string;
    readonly kb: SessionKnowledgeBase;
    readonly visibleMessageCount: number;
    readonly callCount: number;
    readonly usedTokensBefore: number;
    readonly armBootstrap: boolean;
  }) => void;
  readonly consumePendingIndexBootstrap: (threadKey: string) => void;
  readonly clearPendingIndexBootstrap: (threadKey: string) => void;
  readonly snoozeWarning: (
    threadKey: string,
    currentTokens: number,
    currentMessagesSinceCompact: number,
  ) => void;
  readonly mountEntry: (threadKey: string, ref: MountedKnowledgeRef) => void;
  readonly unmountEntry: (threadKey: string, sourceThreadId: string, entryId: string) => void;
  readonly clearMountedEntries: (threadKey: string) => void;
  readonly setCompacting: (threadKey: string, progress: CompactingProgress | null) => void;
  readonly setSelectedModel: (model: string) => void;
  readonly updateThresholds: (partial: Partial<SessionCompactionThresholds>) => void;
}

const EMPTY_THREAD_COMPACTION_STATE: ThreadCompactionState = {
  lastCompactedAt: null,
  lastCompactedMessageCount: 0,
  lastCompactedCallCount: 0,
  lastCompactedUsedTokens: 0,
  pendingIndexBootstrap: false,
  dismissedUntilTokens: null,
  dismissedUntilMessages: null,
};

export const useSessionKnowledgeStore = create<SessionKnowledgeStoreState>()(
  persist(
    (set) => ({
      kbByThreadId: {},
      compactionStateByThreadKey: {},
      mountedRefsByThreadKey: {},
      compactingByThreadKey: {},
      thresholds: DEFAULT_SESSION_COMPACTION_THRESHOLDS,
      selectedModel: "auto",

      setKnowledgeBase: (kb) =>
        set((state) => ({
          kbByThreadId: {
            ...state.kbByThreadId,
            [kb.threadId]: kb,
          },
        })),

      markCompactionComplete: ({
        threadKey,
        kb,
        visibleMessageCount,
        callCount,
        usedTokensBefore,
        armBootstrap,
      }) =>
        set((state) => ({
          kbByThreadId: {
            ...state.kbByThreadId,
            [kb.threadId]: kb,
          },
          compactionStateByThreadKey: {
            ...state.compactionStateByThreadKey,
            [threadKey]: {
              lastCompactedAt: kb.updatedAt,
              lastCompactedMessageCount: visibleMessageCount,
              lastCompactedCallCount: callCount,
              lastCompactedUsedTokens: usedTokensBefore,
              pendingIndexBootstrap: armBootstrap,
              dismissedUntilTokens: null,
              dismissedUntilMessages: null,
            },
          },
        })),

      consumePendingIndexBootstrap: (threadKey) =>
        set((state) => {
          const prev = state.compactionStateByThreadKey[threadKey];
          if (!prev || !prev.pendingIndexBootstrap) return state;
          return {
            compactionStateByThreadKey: {
              ...state.compactionStateByThreadKey,
              [threadKey]: {
                ...prev,
                pendingIndexBootstrap: false,
              },
            },
          };
        }),

      clearPendingIndexBootstrap: (threadKey) =>
        set((state) => {
          const prev = state.compactionStateByThreadKey[threadKey];
          if (!prev || !prev.pendingIndexBootstrap) return state;
          return {
            compactionStateByThreadKey: {
              ...state.compactionStateByThreadKey,
              [threadKey]: {
                ...prev,
                pendingIndexBootstrap: false,
              },
            },
          };
        }),

      snoozeWarning: (threadKey, currentTokens, currentMessagesSinceCompact) =>
        set((state) => {
          const prev = state.compactionStateByThreadKey[threadKey] ?? EMPTY_THREAD_COMPACTION_STATE;
          return {
            compactionStateByThreadKey: {
              ...state.compactionStateByThreadKey,
              [threadKey]: {
                ...prev,
                dismissedUntilTokens: Math.max(currentTokens + 50_000, prev.dismissedUntilTokens ?? 0),
                dismissedUntilMessages: Math.max(
                  currentMessagesSinceCompact + 12,
                  prev.dismissedUntilMessages ?? 0,
                ),
              },
            },
          };
        }),

      mountEntry: (threadKey, ref) =>
        set((state) => {
          const current = state.mountedRefsByThreadKey[threadKey] ?? [];
          const exists = current.some(
            (item) => item.threadId === ref.threadId && item.entry.id === ref.entry.id,
          );
          if (exists) return state;
          return {
            mountedRefsByThreadKey: {
              ...state.mountedRefsByThreadKey,
              [threadKey]: [...current, ref],
            },
          };
        }),

      unmountEntry: (threadKey, sourceThreadId, entryId) =>
        set((state) => {
          const current = state.mountedRefsByThreadKey[threadKey] ?? [];
          const next = current.filter(
            (item) => !(item.threadId === sourceThreadId && item.entry.id === entryId),
          );
          if (next.length === current.length) return state;
          const nextMap = { ...state.mountedRefsByThreadKey };
          if (next.length === 0) {
            delete nextMap[threadKey];
          } else {
            nextMap[threadKey] = next;
          }
          return { mountedRefsByThreadKey: nextMap };
        }),

      clearMountedEntries: (threadKey) =>
        set((state) => {
          if (!state.mountedRefsByThreadKey[threadKey]) return state;
          const nextMap = { ...state.mountedRefsByThreadKey };
          delete nextMap[threadKey];
          return { mountedRefsByThreadKey: nextMap };
        }),

      setCompacting: (threadKey, progress) =>
        set((state) => {
          const next = { ...state.compactingByThreadKey };
          if (progress === null) {
            delete next[threadKey];
          } else {
            next[threadKey] = progress;
          }
          return { compactingByThreadKey: next };
        }),

      setSelectedModel: (model) => set({ selectedModel: model.trim() || "auto" }),

      updateThresholds: (partial) =>
        set((state) => ({
          thresholds: {
            ...state.thresholds,
            ...partial,
          },
        })),
    }),
    {
      name: SESSION_KNOWLEDGE_STORAGE_KEY,
      version: 1,
      storage: createJSONStorage(() =>
        resolveStorage(typeof window !== "undefined" ? window.localStorage : undefined),
      ),
      partialize: (state) => ({
        kbByThreadId: state.kbByThreadId,
        compactionStateByThreadKey: state.compactionStateByThreadKey,
        mountedRefsByThreadKey: state.mountedRefsByThreadKey,
        thresholds: state.thresholds,
        selectedModel: state.selectedModel,
      }),
    },
  ),
);
