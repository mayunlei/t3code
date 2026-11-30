import { parseScopedThreadKey, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type {
  EnvironmentId,
  OrchestrationV2ContextTransfer,
  OrchestrationV2ThreadShell,
  ScopedThreadRef,
  ThreadId,
} from "@t3tools/contracts";

import {
  SESSION_RELATION_META,
  type SessionRelationKind,
  type SessionRelationLink,
} from "../sessionRelationsStore";

export type LineageThreadLike = Pick<
  OrchestrationV2ThreadShell,
  "id" | "title" | "forkedFrom" | "lineage"
> & {
  readonly archivedAt?: unknown;
  readonly updatedAt?: unknown;
};

export interface SessionLineageTreeNode {
  readonly threadId: ThreadId;
  readonly environmentId: EnvironmentId;
  readonly title: string;
  readonly depth: number;
  readonly parentThreadId: ThreadId | null;
  readonly isCurrent: boolean;
  readonly isAncestor: boolean;
  readonly isSibling: boolean;
  readonly isDescendant: boolean;
  readonly isRoot: boolean;
  readonly relationLabel: string;
  readonly forkReason: string | null;
  readonly archived: boolean;
}

export interface ResolvedSessionManualLink {
  readonly linkId: string;
  readonly targetRef: ScopedThreadRef;
  readonly targetTitle: string;
  readonly kind: SessionRelationKind;
  readonly direction: "outgoing" | "incoming";
  readonly relationLabel: string;
  readonly badgeClass: string;
  readonly note: string;
  readonly exists: boolean;
}

export interface SessionLineageView {
  readonly rootThreadId: ThreadId;
  readonly ancestors: ReadonlyArray<SessionLineageTreeNode>;
  readonly treeNodes: ReadonlyArray<SessionLineageTreeNode>;
  readonly manualLinks: ReadonlyArray<ResolvedSessionManualLink>;
  readonly transferLinks: ReadonlyArray<{
    readonly threadId: ThreadId;
    readonly title: string;
    readonly direction: "from" | "to";
  }>;
  readonly siblingCount: number;
  readonly descendantCount: number;
  readonly totalRelatedCount: number;
}

function nativeParentThreadId(thread: LineageThreadLike): ThreadId | null {
  if (thread.forkedFrom?.type === "run") {
    return thread.forkedFrom.threadId;
  }
  return thread.lineage.parentThreadId;
}

function isIncludedInLineageTree(thread: LineageThreadLike, currentThreadId: ThreadId): boolean {
  if (thread.id === currentThreadId) return true;
  if (thread.lineage.relationshipToParent === "subagent") return false;
  if (thread.lineage.sideChat === true) return false;
  if (thread.lineage.workflowStep === true) return false;
  return true;
}

export function buildSessionLineageView(input: {
  readonly currentRef: ScopedThreadRef;
  readonly currentTitle?: string | undefined;
  readonly environmentThreads: ReadonlyArray<LineageThreadLike>;
  readonly allThreadsByKey?: ReadonlyMap<string, { readonly title: string; readonly ref: ScopedThreadRef }> | undefined;
  readonly contextTransfers?: ReadonlyArray<Pick<OrchestrationV2ContextTransfer, "sourceThreadId" | "targetThreadId">> | undefined;
  readonly manualLinks: ReadonlyArray<SessionRelationLink>;
  readonly forkReasonByThreadKey: Readonly<Record<string, string>>;
}): SessionLineageView {
  const { currentRef, environmentThreads, manualLinks, forkReasonByThreadKey } = input;
  const currentKey = scopedThreadKey(currentRef);

  const byId = new Map<ThreadId, LineageThreadLike>();
  for (const thread of environmentThreads) {
    if (isIncludedInLineageTree(thread, currentRef.threadId)) {
      byId.set(thread.id, thread);
    }
  }

  // Build parent map combining native fork/lineage and same-environment manual `fork_of` links.
  const parentOf = new Map<ThreadId, ThreadId>();
  const relationSourceOf = new Map<ThreadId, "native_fork" | "native_lineage" | "manual_fork">();

  for (const thread of byId.values()) {
    const parent = nativeParentThreadId(thread);
    if (parent && parent !== thread.id) {
      parentOf.set(thread.id, parent);
      relationSourceOf.set(
        thread.id,
        thread.forkedFrom?.type === "run" ? "native_fork" : "native_lineage",
      );
    }
  }

  for (const link of manualLinks) {
    if (link.kind !== "fork_of") continue;
    const fromParsed = parseScopedThreadKey(link.fromKey);
    const toParsed = parseScopedThreadKey(link.toKey);
    if (!fromParsed || !toParsed) continue;
    if (
      fromParsed.environmentId !== currentRef.environmentId ||
      toParsed.environmentId !== currentRef.environmentId
    ) {
      continue;
    }
    if (fromParsed.threadId === toParsed.threadId) continue;
    if (!parentOf.has(fromParsed.threadId)) {
      parentOf.set(fromParsed.threadId, toParsed.threadId);
      relationSourceOf.set(fromParsed.threadId, "manual_fork");
    }
  }

  // Build children adjacency map (deduped).
  const childrenOf = new Map<ThreadId, ThreadId[]>();
  for (const [childId, parentId] of parentOf.entries()) {
    const list = childrenOf.get(parentId) ?? [];
    if (!list.includes(childId)) {
      list.push(childId);
      childrenOf.set(parentId, list);
    }
  }

  // Walk upward from current thread to find ancestors and root (cycle-safe).
  const ancestorIds: ThreadId[] = [];
  const seenUp = new Set<ThreadId>([currentRef.threadId]);
  let cursor = parentOf.get(currentRef.threadId) ?? null;
  while (cursor !== null && !seenUp.has(cursor)) {
    seenUp.add(cursor);
    ancestorIds.unshift(cursor);
    cursor = parentOf.get(cursor) ?? null;
  }

  const rootThreadId = ancestorIds[0] ?? currentRef.threadId;
  const ancestorSet = new Set<ThreadId>(ancestorIds);
  const currentParentId = parentOf.get(currentRef.threadId) ?? null;

  // Walk downward from current thread to identify descendants.
  const descendantSet = new Set<ThreadId>();
  const descQueue: ThreadId[] = [...(childrenOf.get(currentRef.threadId) ?? [])];
  while (descQueue.length > 0) {
    const next = descQueue.shift()!;
    if (next === currentRef.threadId || descendantSet.has(next)) continue;
    descendantSet.add(next);
    for (const child of childrenOf.get(next) ?? []) {
      if (!descendantSet.has(child)) descQueue.push(child);
    }
  }

  const getTitle = (threadId: ThreadId): string => {
    const thread = byId.get(threadId);
    if (thread?.title.trim()) return thread.title.trim();
    const key = scopedThreadKey({ environmentId: currentRef.environmentId, threadId });
    const cross = input.allThreadsByKey?.get(key);
    if (cross?.title.trim()) return cross.title.trim();
    if (threadId === currentRef.threadId && input.currentTitle?.trim()) {
      return input.currentTitle.trim();
    }
    return `会话 ${threadId.slice(0, 8)}`;
  };

  const getForkReason = (threadId: ThreadId): string | null => {
    const key = scopedThreadKey({ environmentId: currentRef.environmentId, threadId });
    const explicit = forkReasonByThreadKey[key]?.trim();
    if (explicit) return explicit;
    const manualFork = manualLinks.find(
      (link) => link.fromKey === key && link.kind === "fork_of" && link.note.trim().length > 0,
    );
    return manualFork?.note.trim() ?? null;
  };

  // Traverse the full family tree from rootThreadId (DFS, cycle-safe).
  const treeNodes: SessionLineageTreeNode[] = [];
  const visitedTree = new Set<ThreadId>();
  const visit = (threadId: ThreadId, depth: number) => {
    if (visitedTree.has(threadId)) return;
    visitedTree.add(threadId);
    const parentId = parentOf.get(threadId) ?? null;
    const isCurrent = threadId === currentRef.threadId;
    const isAncestor = ancestorSet.has(threadId);
    const isDescendant = descendantSet.has(threadId);
    const isSibling =
      !isCurrent && currentParentId !== null && parentId === currentParentId;
    const isRoot = threadId === rootThreadId;
    const thread = byId.get(threadId);
    const source = relationSourceOf.get(threadId);
    const relationLabel = isCurrent
      ? "当前会话"
      : isRoot
        ? "根会话"
        : isAncestor
          ? "上游父会话"
          : isSibling
            ? "同级 Fork 分支"
            : isDescendant
              ? source === "manual_fork"
                ? "手动派生分支"
                : "Fork 子分支"
              : "家族分支";

    treeNodes.push({
      threadId,
      environmentId: currentRef.environmentId,
      title: getTitle(threadId),
      depth,
      parentThreadId: parentId,
      isCurrent,
      isAncestor,
      isSibling,
      isDescendant,
      isRoot,
      relationLabel,
      forkReason: getForkReason(threadId),
      archived: thread?.archivedAt != null,
    });

    const children = [...(childrenOf.get(threadId) ?? [])].sort((a, b) => {
      if (a === currentRef.threadId || ancestorSet.has(a)) return -1;
      if (b === currentRef.threadId || ancestorSet.has(b)) return 1;
      return getTitle(a).localeCompare(getTitle(b));
    });
    for (const childId of children) {
      visit(childId, depth + 1);
    }
  };
  visit(rootThreadId, 0);

  const ancestors = treeNodes.filter((node) => node.isAncestor);
  const siblingCount = treeNodes.filter((node) => node.isSibling).length;
  const descendantCount = descendantSet.size;

  // Resolve manual links touching currentRef.
  const resolvedManualLinks: ResolvedSessionManualLink[] = [];
  for (const link of manualLinks) {
    if (link.fromKey !== currentKey && link.toKey !== currentKey) continue;
    const outgoing = link.fromKey === currentKey;
    const otherKey = outgoing ? link.toKey : link.fromKey;
    const parsedOther = parseScopedThreadKey(otherKey);
    if (!parsedOther) continue;
    const meta = SESSION_RELATION_META[link.kind];
    const cross = input.allThreadsByKey?.get(otherKey);
    const sameEnv =
      parsedOther.environmentId === currentRef.environmentId
        ? byId.get(parsedOther.threadId)
        : undefined;
    const targetTitle =
      sameEnv?.title.trim() || cross?.title.trim() || `会话 ${parsedOther.threadId.slice(0, 8)}`;
    resolvedManualLinks.push({
      linkId: link.id,
      targetRef: parsedOther,
      targetTitle,
      kind: link.kind,
      direction: outgoing ? "outgoing" : "incoming",
      relationLabel: outgoing ? meta.forwardLabel : meta.inverseLabel,
      badgeClass: meta.badgeClass,
      note: link.note,
      exists: sameEnv !== undefined || cross !== undefined,
    });
  }

  // Context transfers not already in the lineage tree.
  const transferLinks: Array<{
    readonly threadId: ThreadId;
    readonly title: string;
    readonly direction: "from" | "to";
  }> = [];
  const seenTransfers = new Set<string>();
  for (const transfer of input.contextTransfers ?? []) {
    if (transfer.targetThreadId === currentRef.threadId && transfer.sourceThreadId !== currentRef.threadId) {
      const key = `from:${transfer.sourceThreadId}`;
      if (!seenTransfers.has(key) && !visitedTree.has(transfer.sourceThreadId)) {
        seenTransfers.add(key);
        transferLinks.push({
          threadId: transfer.sourceThreadId,
          title: getTitle(transfer.sourceThreadId),
          direction: "from",
        });
      }
    } else if (
      transfer.sourceThreadId === currentRef.threadId &&
      transfer.targetThreadId !== currentRef.threadId
    ) {
      const key = `to:${transfer.targetThreadId}`;
      if (!seenTransfers.has(key) && !visitedTree.has(transfer.targetThreadId)) {
        seenTransfers.add(key);
        transferLinks.push({
          threadId: transfer.targetThreadId,
          title: getTitle(transfer.targetThreadId),
          direction: "to",
        });
      }
    }
  }

  const distinctOtherKeys = new Set<string>();
  for (const node of treeNodes) {
    if (!node.isCurrent) {
      distinctOtherKeys.add(
        scopedThreadKey({ environmentId: node.environmentId, threadId: node.threadId }),
      );
    }
  }
  for (const link of resolvedManualLinks) {
    distinctOtherKeys.add(scopedThreadKey(link.targetRef));
  }
  for (const transfer of transferLinks) {
    distinctOtherKeys.add(
      scopedThreadKey({ environmentId: currentRef.environmentId, threadId: transfer.threadId }),
    );
  }

  return {
    rootThreadId,
    ancestors,
    treeNodes,
    manualLinks: resolvedManualLinks,
    transferLinks,
    siblingCount,
    descendantCount,
    totalRelatedCount: distinctOtherKeys.size,
  };
}
