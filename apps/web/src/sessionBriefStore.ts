import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { resolveStorage } from "./lib/storage";
import { DEFAULT_LOCAL_OLLAMA_URL, type SessionBriefData } from "./lib/sessionBrief";

export const SESSION_BRIEFS_STORAGE_KEY = "t3code:session-briefs:v1";

export type SessionBriefSource = "ollama" | "heuristic";

export interface StoredSessionBrief {
  readonly brief: SessionBriefData;
  readonly source: SessionBriefSource;
  readonly model: string | null;
  readonly fingerprint: string;
  readonly generatedAt: string;
}

export interface SessionBriefState {
  readonly briefsByThreadKey: Record<string, StoredSessionBrief>;
  readonly collapsedByThreadKey: Record<string, boolean>;
  readonly showBannerOnSwitch: boolean;
  readonly autoGenerateWithOllama: boolean;
  readonly selectedModel: string; // "auto" | "local-only" | "<ollama-model>"
  readonly ollamaUrl: string;
  readonly setStoredBrief: (
    threadRef: ScopedThreadRef,
    entry: StoredSessionBrief,
  ) => void;
  readonly clearStoredBrief: (threadRef: ScopedThreadRef) => void;
  readonly setBannerCollapsed: (threadRef: ScopedThreadRef, collapsed: boolean) => void;
  readonly setShowBannerOnSwitch: (enabled: boolean) => void;
  readonly setAutoGenerateWithOllama: (enabled: boolean) => void;
  readonly setSelectedModel: (model: string) => void;
  readonly setOllamaUrl: (url: string) => void;
}

export const useSessionBriefStore = create<SessionBriefState>()(
  persist(
    (set) => ({
      briefsByThreadKey: {},
      collapsedByThreadKey: {},
      showBannerOnSwitch: true,
      autoGenerateWithOllama: true,
      selectedModel: "auto",
      ollamaUrl: DEFAULT_LOCAL_OLLAMA_URL,

      setStoredBrief: (threadRef, entry) => {
        const key = scopedThreadKey(threadRef);
        set((state) => ({
          briefsByThreadKey: {
            ...state.briefsByThreadKey,
            [key]: entry,
          },
        }));
      },

      clearStoredBrief: (threadRef) => {
        const key = scopedThreadKey(threadRef);
        set((state) => {
          const next = { ...state.briefsByThreadKey };
          delete next[key];
          return { briefsByThreadKey: next };
        });
      },

      setBannerCollapsed: (threadRef, collapsed) => {
        const key = scopedThreadKey(threadRef);
        set((state) => ({
          collapsedByThreadKey: {
            ...state.collapsedByThreadKey,
            [key]: collapsed,
          },
        }));
      },

      setShowBannerOnSwitch: (enabled) => set({ showBannerOnSwitch: enabled }),
      setAutoGenerateWithOllama: (enabled) => set({ autoGenerateWithOllama: enabled }),
      setSelectedModel: (model) =>
        set({ selectedModel: model.trim() || "auto" }),
      setOllamaUrl: (url) =>
        set({ ollamaUrl: url.trim() || DEFAULT_LOCAL_OLLAMA_URL }),
    }),
    {
      name: SESSION_BRIEFS_STORAGE_KEY,
      version: 1,
      storage: createJSONStorage(() =>
        resolveStorage(typeof window !== "undefined" ? window.localStorage : undefined),
      ),
    },
  ),
);
