import type { ScopedThreadRef } from "@t3tools/contracts";
import {
  BookmarkIcon,
  CheckIcon,
  CopyIcon,
  Maximize2Icon,
  PencilIcon,
  PlusIcon,
  StickyNoteIcon,
  TagIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import { cn } from "../../lib/utils";
import {
  formatSessionAnnotationsMarkdown,
  resolveSessionStatusPreset,
  selectSessionAnnotationRecord,
  SESSION_STATUS_PRESETS,
  SESSION_TAG_COLOR_OPTIONS,
  useSessionAnnotationsStore,
  type SessionAnnotationKind,
  type SessionMarkerColor,
} from "../../sessionAnnotationsStore";
import { ThreadDetailsSection } from "./ThreadDetailsSection";

const COLOR_BADGE_CLASSES: Record<SessionMarkerColor, string> = {
  blue: "border-blue-500/40 bg-blue-500/15 text-blue-300 light:text-blue-700",
  emerald: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300 light:text-emerald-700",
  amber: "border-amber-500/40 bg-amber-500/15 text-amber-300 light:text-amber-700",
  rose: "border-rose-500/40 bg-rose-500/15 text-rose-300 light:text-rose-700",
  purple: "border-purple-500/40 bg-purple-500/15 text-purple-300 light:text-purple-700",
  zinc: "border-border bg-secondary text-foreground/90",
};

const COLOR_DOT_CLASSES: Record<SessionMarkerColor, string> = {
  blue: "bg-blue-400",
  emerald: "bg-emerald-400",
  amber: "bg-amber-400",
  rose: "bg-rose-400",
  purple: "bg-purple-400",
  zinc: "bg-zinc-400",
};

const ENTRY_KIND_META: Record<
  SessionAnnotationKind,
  { readonly label: string; readonly badgeClass: string }
> = {
  note: {
    label: "注释",
    badgeClass: "border-blue-500/35 bg-blue-500/15 text-blue-300 light:text-blue-700",
  },
  milestone: {
    label: "节点",
    badgeClass: "border-emerald-500/35 bg-emerald-500/15 text-emerald-300 light:text-emerald-700",
  },
  todo: {
    label: "待办",
    badgeClass: "border-amber-500/35 bg-amber-500/15 text-amber-300 light:text-amber-700",
  },
  warning: {
    label: "注意",
    badgeClass: "border-rose-500/35 bg-rose-500/15 text-rose-300 light:text-rose-700",
  },
};

function formatShortTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString(undefined, {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function ThreadSessionAnnotationsBody({
  threadRef,
  threadTitle,
  mode = "compact",
}: {
  readonly threadRef: ScopedThreadRef;
  readonly threadTitle?: string | undefined;
  readonly mode?: "compact" | "full";
}) {
  const record = useSessionAnnotationsStore((state) =>
    selectSessionAnnotationRecord(state.byThreadKey, threadRef),
  );
  const setSummary = useSessionAnnotationsStore((state) => state.setSummary);
  const setStatusMarker = useSessionAnnotationsStore((state) => state.setStatusMarker);
  const addTag = useSessionAnnotationsStore((state) => state.addTag);
  const removeTag = useSessionAnnotationsStore((state) => state.removeTag);
  const addEntry = useSessionAnnotationsStore((state) => state.addEntry);
  const updateEntry = useSessionAnnotationsStore((state) => state.updateEntry);
  const removeEntry = useSessionAnnotationsStore((state) => state.removeEntry);

  const [tagDraft, setTagDraft] = useState("");
  const [tagColor, setTagColor] = useState<SessionMarkerColor>("blue");
  const [showTagInput, setShowTagInput] = useState(false);

  const [entryDraft, setEntryDraft] = useState("");
  const [entryKind, setEntryKind] = useState<SessionAnnotationKind>("note");
  const [editingEntryId, setEditingEntryId] = useState<string | null>(null);
  const [editingContent, setEditingContent] = useState("");
  const [copied, setCopied] = useState(false);

  const handleAddTag = () => {
    const trimmed = tagDraft.trim();
    if (!trimmed) return;
    addTag(threadRef, trimmed, tagColor);
    setTagDraft("");
    if (mode === "compact") setShowTagInput(false);
  };

  const handleAddEntry = () => {
    const trimmed = entryDraft.trim();
    if (!trimmed) return;
    addEntry(threadRef, entryKind, trimmed);
    setEntryDraft("");
  };

  const handleSaveEdit = (entryId: string) => {
    const trimmed = editingContent.trim();
    if (trimmed) {
      updateEntry(threadRef, entryId, { content: trimmed });
    }
    setEditingEntryId(null);
    setEditingContent("");
  };

  const handleCopyMarkdown = () => {
    const markdown = formatSessionAnnotationsMarkdown(threadTitle ?? "Session", record);
    void navigator.clipboard?.writeText(markdown).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
  };

  const activeStatus = resolveSessionStatusPreset(record.statusMarker);

  return (
    <div
      className={cn("space-y-3", mode === "compact" ? "px-2.5 pb-1 text-xs" : "text-sm")}
      data-thread-session-annotations
    >
      {/* Status Markers */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1 text-2xs font-medium text-muted-foreground">
            <BookmarkIcon className="size-3" aria-hidden />
            状态标记
          </span>
          {activeStatus ? (
            <button
              type="button"
              className="text-2xs text-muted-foreground transition-colors hover:text-foreground"
              onClick={() => setStatusMarker(threadRef, null)}
            >
              清除
            </button>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-1">
          {SESSION_STATUS_PRESETS.map((preset) => {
            const active = record.statusMarker === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => setStatusMarker(threadRef, preset.id)}
                className={cn(
                  "inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-2xs font-medium transition-colors",
                  active
                    ? COLOR_BADGE_CLASSES[preset.color]
                    : "border-border/70 bg-transparent text-muted-foreground hover:border-border hover:text-foreground",
                )}
              >
                <span className={cn("size-1.5 rounded-full", COLOR_DOT_CLASSES[preset.color])} />
                {preset.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Tags */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1 text-2xs font-medium text-muted-foreground">
            <TagIcon className="size-3" aria-hidden />
            标签
          </span>
          <button
            type="button"
            onClick={() => setShowTagInput((open) => !open)}
            className="inline-flex items-center gap-0.5 text-2xs text-muted-foreground transition-colors hover:text-foreground"
          >
            <PlusIcon className="size-3" aria-hidden />
            添加
          </button>
        </div>
        {record.tags.length > 0 ? (
          <div className="flex flex-wrap gap-1">
            {record.tags.map((tag) => (
              <span
                key={tag.id}
                className={cn(
                  "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-2xs font-medium",
                  COLOR_BADGE_CLASSES[tag.color],
                )}
              >
                <span className="max-w-32 truncate">{tag.label}</span>
                <button
                  type="button"
                  aria-label={`移除标签 ${tag.label}`}
                  onClick={() => removeTag(threadRef, tag.id)}
                  className="rounded-full opacity-75 transition-opacity hover:opacity-100"
                >
                  <XIcon className="size-2.5" aria-hidden />
                </button>
              </span>
            ))}
          </div>
        ) : !showTagInput ? (
          <div className="text-2xs text-muted-foreground/80">暂无标签，点击“添加”创建标记</div>
        ) : null}

        {showTagInput || mode === "full" ? (
          <div className="space-y-1.5 rounded-lg border border-border/70 bg-background/60 p-1.5">
            <div className="flex items-center gap-1">
              <input
                type="text"
                value={tagDraft}
                onChange={(event) => setTagDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    handleAddTag();
                  }
                }}
                placeholder="输入标签名，回车添加..."
                className="min-w-0 flex-1 bg-transparent px-1.5 py-0.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
              />
              <button
                type="button"
                onClick={handleAddTag}
                className="shrink-0 rounded-md border border-border bg-secondary px-2 py-0.5 text-2xs font-medium text-foreground transition-colors hover:bg-accent"
              >
                添加
              </button>
            </div>
            <div className="flex items-center gap-1.5 px-1">
              {SESSION_TAG_COLOR_OPTIONS.map((color) => (
                <button
                  key={color}
                  type="button"
                  aria-label={`标签颜色 ${color}`}
                  onClick={() => setTagColor(color)}
                  className={cn(
                    "size-3.5 rounded-full transition-transform",
                    COLOR_DOT_CLASSES[color],
                    tagColor === color
                      ? "ring-2 ring-foreground ring-offset-1 ring-offset-background"
                      : "opacity-65 hover:opacity-100",
                  )}
                />
              ))}
            </div>
          </div>
        ) : null}
      </div>

      {/* Session Summary / Notes */}
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1 text-2xs font-medium text-muted-foreground">
            <StickyNoteIcon className="size-3" aria-hidden />
            会话注释说明
          </span>
          {record.summary.trim().length > 0 || record.entries.length > 0 ? (
            <button
              type="button"
              onClick={handleCopyMarkdown}
              className="inline-flex items-center gap-1 text-2xs text-muted-foreground transition-colors hover:text-foreground"
            >
              {copied ? (
                <>
                  <CheckIcon className="size-3 text-emerald-400" aria-hidden />
                  已复制
                </>
              ) : (
                <>
                  <CopyIcon className="size-3" aria-hidden />
                  复制 MD
                </>
              )}
            </button>
          ) : null}
        </div>
        <textarea
          value={record.summary}
          onChange={(event) => setSummary(threadRef, event.target.value)}
          rows={mode === "compact" ? 3 : 5}
          placeholder="记录本会话的目标、结论、改动要点或后续注意事项（自动本地保存）..."
          className="w-full resize-y rounded-lg border border-border/80 bg-background/70 px-2 py-1.5 text-xs leading-relaxed text-foreground placeholder:text-muted-foreground focus:border-primary/60 focus:outline-none"
        />
      </div>

      {/* Timestamped Annotation Entries */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-2xs font-medium text-muted-foreground">
            标注记录{record.entries.length > 0 ? ` (${record.entries.length})` : ""}
          </span>
          <div className="flex items-center gap-1">
            {(Object.keys(ENTRY_KIND_META) as SessionAnnotationKind[]).map((kind) => (
              <button
                key={kind}
                type="button"
                onClick={() => setEntryKind(kind)}
                className={cn(
                  "rounded border px-1.5 py-0.5 text-3xs font-medium transition-colors",
                  entryKind === kind
                    ? ENTRY_KIND_META[kind].badgeClass
                    : "border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                {ENTRY_KIND_META[kind].label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-start gap-1.5">
          <input
            type="text"
            value={entryDraft}
            onChange={(event) => setEntryDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                handleAddEntry();
              }
            }}
            placeholder={`新增${ENTRY_KIND_META[entryKind].label}，按回车保存...`}
            className="min-w-0 flex-1 rounded-lg border border-border/80 bg-background/70 px-2 py-1 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary/60 focus:outline-none"
          />
          <button
            type="button"
            onClick={handleAddEntry}
            disabled={entryDraft.trim().length === 0}
            className="shrink-0 rounded-lg border border-border bg-secondary px-2 py-1 text-xs font-medium text-foreground transition-colors hover:bg-accent disabled:opacity-40"
          >
            记录
          </button>
        </div>

        {record.entries.length > 0 ? (
          <ul
            className={cn(
              "space-y-1.5 overflow-y-auto",
              mode === "compact" ? "max-h-44 pr-0.5" : "max-h-none",
            )}
          >
            {record.entries.map((entry) => {
              const meta = ENTRY_KIND_META[entry.kind];
              const isEditing = editingEntryId === entry.id;
              return (
                <li
                  key={entry.id}
                  className="group rounded-lg border border-border/70 bg-background/55 px-2 py-1.5"
                >
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={cn(
                          "rounded border px-1.5 py-px text-3xs font-medium",
                          meta.badgeClass,
                        )}
                      >
                        {meta.label}
                      </span>
                      <span className="text-3xs text-muted-foreground tabular-nums">
                        {formatShortTime(entry.createdAt)}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 opacity-70 transition-opacity group-hover:opacity-100">
                      <button
                        type="button"
                        aria-label="编辑标注"
                        onClick={() => {
                          setEditingEntryId(entry.id);
                          setEditingContent(entry.content);
                        }}
                        className="rounded p-0.5 text-muted-foreground hover:text-foreground"
                      >
                        <PencilIcon className="size-3" aria-hidden />
                      </button>
                      <button
                        type="button"
                        aria-label="删除标注"
                        onClick={() => removeEntry(threadRef, entry.id)}
                        className="rounded p-0.5 text-muted-foreground hover:text-rose-400"
                      >
                        <Trash2Icon className="size-3" aria-hidden />
                      </button>
                    </div>
                  </div>
                  {isEditing ? (
                    <div className="flex items-center gap-1">
                      <input
                        type="text"
                        value={editingContent}
                        onChange={(event) => setEditingContent(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            handleSaveEdit(entry.id);
                          } else if (event.key === "Escape") {
                            setEditingEntryId(null);
                          }
                        }}
                        className="min-w-0 flex-1 rounded border border-primary/60 bg-background px-1.5 py-0.5 text-xs text-foreground focus:outline-none"
                        autoFocus
                      />
                      <button
                        type="button"
                        onClick={() => handleSaveEdit(entry.id)}
                        className="rounded border border-border bg-secondary px-1.5 py-0.5 text-2xs text-foreground hover:bg-accent"
                      >
                        保存
                      </button>
                    </div>
                  ) : (
                    <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-foreground">
                      {entry.content}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>
    </div>
  );
}

export function ThreadSessionAnnotationsPanel({
  threadRef,
  threadTitle,
  onOpenInRightPanel,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly threadTitle?: string | undefined;
  readonly onOpenInRightPanel?: (() => void) | undefined;
}) {
  return (
    <ThreadDetailsSection
      headingId="thread-details-session-notes-heading"
      title="会话标注与注释"
      actions={
        onOpenInRightPanel ? (
          <button
            type="button"
            onClick={onOpenInRightPanel}
            title="在右侧产物面板打开完整视图"
            className="inline-flex items-center gap-1 rounded px-1 py-0.5 text-2xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <Maximize2Icon className="size-3" aria-hidden />
          </button>
        ) : undefined
      }
    >
      <ThreadSessionAnnotationsBody
        threadRef={threadRef}
        threadTitle={threadTitle}
        mode="compact"
      />
    </ThreadDetailsSection>
  );
}
