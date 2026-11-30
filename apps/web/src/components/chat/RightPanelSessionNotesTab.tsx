import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import type {
  OrchestrationV2ContextTransfer,
  ScopedThreadRef,
  ServerProvider,
} from "@t3tools/contracts";
import { BookOpenIcon, CoinsIcon, GitBranchIcon, SparklesIcon, StickyNoteIcon } from "lucide-react";
import { useState } from "react";

import type { SessionBriefProjection } from "../../lib/sessionBrief";
import type { SessionTokenUsageProjection } from "../../lib/sessionTokenUsage";
import { cn } from "../../lib/utils";
import { ScrollArea } from "../ui/scroll-area";
import { ThreadSessionAnnotationsBody } from "./ThreadSessionAnnotationsPanel";
import { ThreadSessionBriefBody } from "./ThreadSessionBriefBanner";
import { ThreadSessionKnowledgeBody } from "./ThreadSessionKnowledgePanel";
import { ThreadSessionRelationsBody } from "./ThreadSessionRelationsPanel";
import { ThreadSessionTokenUsageBody } from "./ThreadSessionTokenUsagePanel";

export type RightPanelNotesProjection = SessionTokenUsageProjection &
  SessionBriefProjection & {
    readonly contextTransfers?: ReadonlyArray<
      Pick<OrchestrationV2ContextTransfer, "sourceThreadId" | "targetThreadId">
    >;
  };

type NotesSectionFilter = "all" | "brief" | "knowledge" | "relations" | "annotations" | "tokens";

const SECTION_TABS: ReadonlyArray<{ readonly id: NotesSectionFilter; readonly label: string }> = [
  { id: "all", label: "全部" },
  { id: "brief", label: "速览 Brief" },
  { id: "knowledge", label: "知识库 KB" },
  { id: "relations", label: "会话关系" },
  { id: "annotations", label: "标注说明" },
  { id: "tokens", label: "Token" },
];

export function RightPanelSessionNotesTab({
  threadRef,
  threadTitle,
  workspaceRoot,
  projection,
  providers,
  contextWindow,
  lastActivityAt,
  freshSessionAvailable,
  isWorking,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly threadTitle?: string | undefined;
  readonly workspaceRoot?: string | null | undefined;
  readonly projection: RightPanelNotesProjection | null | undefined;
  readonly providers: readonly ServerProvider[];
  readonly contextWindow?: ContextWindowSnapshot | null | undefined;
  readonly lastActivityAt?: string | null | undefined;
  readonly freshSessionAvailable?: boolean | undefined;
  readonly isWorking?: boolean | undefined;
}) {
  const [activeFilter, setActiveFilter] = useState<NotesSectionFilter>("all");

  const showBrief = activeFilter === "all" || activeFilter === "brief";
  const showKnowledge = activeFilter === "all" || activeFilter === "knowledge";
  const showRelations = activeFilter === "all" || activeFilter === "relations";
  const showAnnotations = activeFilter === "all" || activeFilter === "annotations";
  const showTokens = activeFilter === "all" || activeFilter === "tokens";

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-border/80 px-3 py-2">
        {SECTION_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveFilter(tab.id)}
            className={cn(
              "rounded-md px-2 py-1 text-xs font-medium transition",
              activeFilter === tab.id
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-accent hover:text-foreground",
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <ScrollArea scrollFade className="min-h-0 flex-1">
        <div className="space-y-5 p-4">
          {showBrief ? (
            <section className="space-y-2.5">
              <header className="flex items-center gap-1.5 border-b border-border/70 pb-2">
                <SparklesIcon className="size-4 text-indigo-300 light:text-indigo-600" aria-hidden />
                <h2 className="text-sm font-semibold text-foreground">会话上下文速览（Brief）</h2>
              </header>
              <ThreadSessionBriefBody
                threadRef={threadRef}
                threadTitle={threadTitle}
                projection={projection}
                mode="full"
              />
            </section>
          ) : null}

          {showKnowledge ? (
            <section className="space-y-2.5">
              <header className="flex items-center gap-1.5 border-b border-border/70 pb-2">
                <BookOpenIcon className="size-4 text-amber-300 light:text-amber-600" aria-hidden />
                <h2 className="text-sm font-semibold text-foreground">会话压缩与按需知识库（KB）</h2>
              </header>
              <ThreadSessionKnowledgeBody
                threadRef={threadRef}
                threadTitle={threadTitle}
                workspaceRoot={workspaceRoot}
                projection={projection}
                providers={providers}
                contextWindow={contextWindow}
                lastActivityAt={lastActivityAt}
                freshSessionAvailable={freshSessionAvailable}
                isWorking={isWorking}
              />
            </section>
          ) : null}

          {showRelations ? (
            <section className="space-y-2.5">
              <header className="flex items-center gap-1.5 border-b border-border/70 pb-2">
                <GitBranchIcon className="size-4 text-violet-300 light:text-violet-600" aria-hidden />
                <h2 className="text-sm font-semibold text-foreground">多会话血缘与关系图谱</h2>
              </header>
              <ThreadSessionRelationsBody
                threadRef={threadRef}
                threadTitle={threadTitle}
                contextTransfers={projection?.contextTransfers}
              />
            </section>
          ) : null}

          {showAnnotations ? (
            <section className="space-y-2.5">
              <header className="flex items-center gap-1.5 border-b border-border/70 pb-2">
                <StickyNoteIcon className="size-4 text-muted-foreground" aria-hidden />
                <h2 className="text-sm font-semibold text-foreground">会话标注与注释说明</h2>
              </header>
              <ThreadSessionAnnotationsBody
                threadRef={threadRef}
                threadTitle={threadTitle}
                mode="full"
              />
            </section>
          ) : null}

          {showTokens ? (
            <section className="space-y-2.5">
              <header className="flex items-center gap-1.5 border-b border-border/70 pb-2">
                <CoinsIcon className="size-4 text-muted-foreground" aria-hidden />
                <h2 className="text-sm font-semibold text-foreground">本会话 Token 消耗（按模型区分）</h2>
              </header>
              <ThreadSessionTokenUsageBody
                projection={projection}
                providers={providers}
                mode="full"
              />
            </section>
          ) : null}
        </div>
      </ScrollArea>
    </div>
  );
}
