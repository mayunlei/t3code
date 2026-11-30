import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { OrchestrationV2ContextTransfer, ScopedThreadRef } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import {
  ArrowRightIcon,
  CheckIcon,
  GitBranchIcon,
  GitForkIcon,
  Link2Icon,
  PencilIcon,
  PlusIcon,
  SearchIcon,
  Trash2Icon,
} from "lucide-react";
import { useMemo, useState } from "react";

import { buildSessionLineageView } from "../../lib/sessionLineageGraph";
import { cn } from "../../lib/utils";
import {
  SESSION_STATUS_PRESETS,
  useSessionAnnotationsStore,
} from "../../sessionAnnotationsStore";

function resolveStatusLabel(statusMarker: string | null | undefined): string | null {
  if (!statusMarker) return null;
  return SESSION_STATUS_PRESETS.find((preset) => preset.id === statusMarker)?.label ?? statusMarker;
}
import { useSessionBriefStore } from "../../sessionBriefStore";
import {
  SESSION_RELATION_META,
  type SessionRelationKind,
  useSessionRelationsStore,
} from "../../sessionRelationsStore";
import { useThreadShells } from "../../state/entities";
import { buildThreadRouteParams } from "../../threadRoutes";

const RELATION_KINDS: ReadonlyArray<SessionRelationKind> = [
  "fork_of",
  "depends_on",
  "follow_up",
  "parallel",
  "related",
];

export function ThreadSessionRelationsBody({
  threadRef,
  threadTitle,
  contextTransfers,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly threadTitle?: string | undefined;
  readonly contextTransfers?:
    | ReadonlyArray<Pick<OrchestrationV2ContextTransfer, "sourceThreadId" | "targetThreadId">>
    | undefined;
}) {
  const navigate = useNavigate();
  const currentKey = scopedThreadKey(threadRef);
  const allThreads = useThreadShells();
  const manualLinks = useSessionRelationsStore((state) => state.links);
  const forkReasonByThreadKey = useSessionRelationsStore((state) => state.forkReasonByThreadKey);
  const setForkReason = useSessionRelationsStore((state) => state.setForkReason);
  const addLink = useSessionRelationsStore((state) => state.addLink);
  const removeLink = useSessionRelationsStore((state) => state.removeLink);

  const annotationsByKey = useSessionAnnotationsStore((state) => state.byThreadKey);
  const briefsByKey = useSessionBriefStore((state) => state.briefsByThreadKey);

  const currentForkReason = forkReasonByThreadKey[currentKey] ?? "";
  const [editingReason, setEditingReason] = useState(false);
  const [reasonDraft, setReasonDraft] = useState(currentForkReason);

  const [addingLink, setAddingLink] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedTargetKey, setSelectedTargetKey] = useState("");
  const [selectedKind, setSelectedKind] = useState<SessionRelationKind>("related");
  const [linkNote, setLinkNote] = useState("");

  const lineageView = useMemo(() => {
    const envThreads = allThreads.filter(
      (entry) => entry.environmentId === threadRef.environmentId,
    );
    const allByKey = new Map(
      allThreads.map((entry) => [
        scopedThreadKey({ environmentId: entry.environmentId, threadId: entry.id }),
        {
          title: entry.title,
          ref: { environmentId: entry.environmentId, threadId: entry.id },
        },
      ]),
    );
    return buildSessionLineageView({
      currentRef: threadRef,
      currentTitle: threadTitle,
      environmentThreads: envThreads,
      allThreadsByKey: allByKey,
      contextTransfers,
      manualLinks,
      forkReasonByThreadKey,
    });
  }, [allThreads, contextTransfers, forkReasonByThreadKey, manualLinks, threadRef, threadTitle]);

  const candidateThreads = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return allThreads
      .filter((entry) => {
        if (entry.lineage.relationshipToParent === "subagent") return false;
        if (entry.lineage.sideChat === true) return false;
        const key = scopedThreadKey({
          environmentId: entry.environmentId,
          threadId: entry.id,
        });
        if (key === currentKey) return false;
        if (!query) return true;
        return (
          entry.title.toLowerCase().includes(query) ||
          entry.id.toLowerCase().includes(query)
        );
      })
      .slice(0, 30);
  }, [allThreads, currentKey, searchQuery]);

  const jumpToThread = (target: ScopedThreadRef) => {
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(target),
    });
  };

  const handleSaveReason = () => {
    setForkReason(threadRef, reasonDraft);
    setEditingReason(false);
  };

  const handleAddLink = () => {
    const match = allThreads.find(
      (entry) =>
        scopedThreadKey({ environmentId: entry.environmentId, threadId: entry.id }) ===
        selectedTargetKey,
    );
    if (!match) return;
    addLink({
      fromRef: threadRef,
      toRef: { environmentId: match.environmentId, threadId: match.id },
      kind: selectedKind,
      note: linkNote,
    });
    setSelectedTargetKey("");
    setLinkNote("");
    setSearchQuery("");
    setAddingLink(false);
  };

  return (
    <div className="space-y-3.5 text-xs">
      {/* 1. Fork / branch positioning note */}
      <div className="rounded-lg border border-border/80 bg-card/60 p-2.5">
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 font-semibold text-foreground">
            <GitForkIcon className="size-3.5 text-violet-300 light:text-violet-600" aria-hidden />
            <span>本会话定位 / Fork 原因说明</span>
          </div>
          {!editingReason ? (
            <button
              type="button"
              onClick={() => {
                setReasonDraft(currentForkReason);
                setEditingReason(true);
              }}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <PencilIcon className="size-3" aria-hidden />
              {currentForkReason ? "编辑" : "添加"}
            </button>
          ) : null}
        </div>
        {editingReason ? (
          <div className="space-y-1.5">
            <textarea
              rows={2}
              value={reasonDraft}
              onChange={(event) => setReasonDraft(event.target.value)}
              placeholder="例如：从主会话 Fork 出来，单独验证方案 B（DuckDB）的查询性能，不改原实现"
              className="w-full resize-none rounded-md border border-border bg-background px-2 py-1.5 text-xs text-foreground outline-none focus:border-ring"
            />
            <div className="flex justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setEditingReason(false)}
                className="rounded-md border border-border px-2 py-1 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleSaveReason}
                className="inline-flex items-center gap-1 rounded-md bg-primary px-2 py-1 text-[11px] font-medium text-primary-foreground hover:opacity-90"
              >
                <CheckIcon className="size-3" aria-hidden />
                保存
              </button>
            </div>
          </div>
        ) : currentForkReason ? (
          <p className="whitespace-pre-wrap text-foreground">{currentForkReason}</p>
        ) : (
          <p className="text-[11px] text-muted-foreground">
            记录「为什么从父会话 Fork 出来」或本分支的独立目标，后续切换回来以及生成 Brief 时会自动带上。
          </p>
        )}
      </div>

      {/* 2. Automatic + Manual Fork Lineage Tree */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 font-semibold text-foreground">
            <GitBranchIcon className="size-3.5 text-violet-300 light:text-violet-600" aria-hidden />
            <span>会话血缘树（自动追踪 Fork 关系）</span>
          </div>
          <span className="text-[11px] text-muted-foreground">
            {lineageView.treeNodes.length} 个节点
          </span>
        </div>

        {lineageView.treeNodes.length <= 1 ? (
          <div className="rounded-lg border border-dashed border-border/80 px-3 py-2.5 text-[11px] text-muted-foreground">
            当前会话是独立根节点（暂无父会话或 Fork 子分支）。当你从某条回复 Fork 新会话，或在下方手动添加「派生自 (Fork)」关联时，这里会自动展示完整家族树。
          </div>
        ) : (
          <ul className="space-y-1">
            {lineageView.treeNodes.map((node) => {
              const nodeKey = scopedThreadKey({
                environmentId: node.environmentId,
                threadId: node.threadId,
              });
              const annotation = annotationsByKey[nodeKey];
              const cachedBrief = briefsByKey[nodeKey];
              return (
                <li
                  key={node.threadId}
                  style={{ paddingLeft: `${Math.min(node.depth, 5) * 14}px` }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      if (!node.isCurrent) {
                        jumpToThread({
                          environmentId: node.environmentId,
                          threadId: node.threadId,
                        });
                      }
                    }}
                    className={cn(
                      "group flex w-full flex-col gap-1 rounded-lg border px-2.5 py-2 text-left transition",
                      node.isCurrent
                        ? "border-primary/60 bg-primary/12"
                        : "cursor-pointer border-border/80 bg-card/50 hover:border-border hover:bg-accent/70",
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        {node.depth > 0 ? (
                          <span className="text-muted-foreground select-none">└</span>
                        ) : null}
                        <span className="truncate font-medium text-foreground">{node.title}</span>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        {resolveStatusLabel(annotation?.statusMarker) ? (
                          <span className="rounded-full border border-border bg-muted/70 px-1.5 py-0.5 text-[10px] text-foreground">
                            {resolveStatusLabel(annotation?.statusMarker)}
                          </span>
                        ) : null}
                        <span
                          className={cn(
                            "rounded-full px-1.5 py-0.5 text-[10px] font-medium",
                            node.isCurrent
                              ? "bg-primary text-primary-foreground"
                              : "bg-muted text-muted-foreground",
                          )}
                        >
                          {node.relationLabel}
                        </span>
                      </div>
                    </div>
                    {node.forkReason ? (
                      <div className="text-[11px] text-violet-200 light:text-violet-700">
                        分支说明：{node.forkReason}
                      </div>
                    ) : null}
                    {cachedBrief?.brief.oneLiner ? (
                      <div className="truncate text-[11px] text-muted-foreground">
                        速览：{cachedBrief.brief.oneLiner}
                      </div>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* 3. Custom Bidirectional Links */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 font-semibold text-foreground">
            <Link2Icon className="size-3.5 text-sky-300 light:text-sky-600" aria-hidden />
            <span>自定义关联会话（双向同步）</span>
          </div>
          <button
            type="button"
            onClick={() => setAddingLink((prev) => !prev)}
            className="inline-flex h-6 items-center gap-1 rounded-md border border-border bg-muted/60 px-2 text-[11px] font-medium text-foreground hover:bg-accent"
          >
            <PlusIcon className="size-3" aria-hidden />
            {addingLink ? "收起" : "关联会话"}
          </button>
        </div>

        {addingLink ? (
          <div className="space-y-2 rounded-lg border border-border bg-card/70 p-2.5">
            <div className="relative">
              <SearchIcon className="pointer-events-none absolute top-2 left-2 size-3.5 text-muted-foreground" />
              <input
                type="text"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="搜索要关联的会话标题…"
                className="w-full rounded-md border border-border bg-background py-1.5 pr-2 pl-7 text-xs text-foreground outline-none focus:border-ring"
              />
            </div>

            <select
              aria-label="选择目标会话"
              value={selectedTargetKey}
              onChange={(event) => setSelectedTargetKey(event.target.value)}
              className="w-full rounded-md border border-border bg-background px-2 py-1.5 text-xs text-foreground outline-none focus:border-ring"
            >
              <option value="">请选择一个会话（共 {candidateThreads.length} 个候选）</option>
              {candidateThreads.map((entry) => {
                const key = scopedThreadKey({
                  environmentId: entry.environmentId,
                  threadId: entry.id,
                });
                return (
                  <option key={key} value={key}>
                    {entry.title || `会话 ${entry.id.slice(0, 8)}`}
                  </option>
                );
              })}
            </select>

            <div className="flex flex-wrap gap-1">
              {RELATION_KINDS.map((kind) => (
                <button
                  key={kind}
                  type="button"
                  onClick={() => setSelectedKind(kind)}
                  className={cn(
                    "rounded-full border px-2 py-0.5 text-[11px] transition",
                    selectedKind === kind
                      ? SESSION_RELATION_META[kind].badgeClass
                      : "border-border bg-background text-muted-foreground hover:text-foreground",
                  )}
                >
                  {SESSION_RELATION_META[kind].forwardLabel}
                </button>
              ))}
            </div>

            <input
              type="text"
              value={linkNote}
              onChange={(event) => setLinkNote(event.target.value)}
              placeholder="一句话说明两者的关系（可选，例如：方案 B 对比测试 / 等待对方先合并）"
              className="w-full rounded-md border border-border bg-background px-2 py-1.5 text-xs text-foreground outline-none focus:border-ring"
            />

            <div className="flex justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setAddingLink(false)}
                className="rounded-md border border-border px-2.5 py-1 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                取消
              </button>
              <button
                type="button"
                disabled={!selectedTargetKey}
                onClick={handleAddLink}
                className="rounded-md bg-primary px-2.5 py-1 text-[11px] font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
              >
                添加关联
              </button>
            </div>
          </div>
        ) : null}

        {lineageView.manualLinks.length === 0 && lineageView.transferLinks.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border/80 px-3 py-2 text-[11px] text-muted-foreground">
            暂无手动关联。点击右上角「关联会话」，可把并行方案、前置调研、后续跟进的多个会话串成网络。
          </div>
        ) : (
          <ul className="space-y-1.5">
            {lineageView.manualLinks.map((link) => (
              <li
                key={link.linkId}
                className="flex items-start justify-between gap-2 rounded-lg border border-border/80 bg-card/50 px-2.5 py-2"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={cn(
                        "rounded-full border px-1.5 py-0.5 text-[10px] font-medium",
                        link.badgeClass,
                      )}
                    >
                      {link.relationLabel}
                    </span>
                    <button
                      type="button"
                      onClick={() => jumpToThread(link.targetRef)}
                      className="inline-flex min-w-0 items-center gap-1 font-medium text-foreground hover:underline"
                    >
                      <span className="truncate">{link.targetTitle}</span>
                      <ArrowRightIcon className="size-3 shrink-0 text-muted-foreground" />
                    </button>
                  </div>
                  {link.note ? (
                    <p className="text-[11px] text-muted-foreground">{link.note}</p>
                  ) : null}
                </div>
                <button
                  type="button"
                  onClick={() => removeLink(link.linkId)}
                  className="shrink-0 rounded p-1 text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
                  title="移除此关联"
                  aria-label="移除此关联"
                >
                  <Trash2Icon className="size-3.5" aria-hidden />
                </button>
              </li>
            ))}

            {lineageView.transferLinks.map((transfer) => (
              <li
                key={`${transfer.direction}:${transfer.threadId}`}
                className="flex items-center justify-between gap-2 rounded-lg border border-border/80 bg-card/50 px-2.5 py-2"
              >
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="rounded-full border border-border bg-muted/60 px-1.5 py-0.5 text-[10px] text-foreground">
                    {transfer.direction === "from" ? "上下文转入自" : "上下文转出到"}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      jumpToThread({
                        environmentId: threadRef.environmentId,
                        threadId: transfer.threadId,
                      })
                    }
                    className="inline-flex min-w-0 items-center gap-1 font-medium text-foreground hover:underline"
                  >
                    <span className="truncate">{transfer.title}</span>
                    <ArrowRightIcon className="size-3 shrink-0 text-muted-foreground" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
