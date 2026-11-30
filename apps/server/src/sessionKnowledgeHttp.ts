import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import * as ServerConfig from "./config.ts";
import {
  DEFAULT_LOCAL_OLLAMA_BASE_URL,
  normalizeLocalOllamaBaseUrl,
  selectRecommendedOllamaModel,
  type LocalBriefModelInfo,
} from "./localBriefHttp.ts";
import { requestUrl } from "./requestUrl.ts";

export const SESSION_KB_COMPACT_PATH = "/api/session-kb/compact";
export const SESSION_KB_THREAD_PATH = "/api/session-kb/thread";
export const SESSION_KB_LIST_PATH = "/api/session-kb/list";
export const SESSION_KB_SEARCH_PATH = "/api/session-kb/search";
export const SESSION_KB_ENTRY_PATH = "/api/session-kb/entry";
export const SESSION_KB_ENTRY_DELETE_PATH = "/api/session-kb/entry/delete";

export const SESSION_KB_CATEGORIES = [
  "goal",
  "decision",
  "architecture",
  "finding",
  "artifact",
  "todo",
] as const;

export type SessionKnowledgeCategory = (typeof SESSION_KB_CATEGORIES)[number];

export const SESSION_KB_CATEGORY_LABELS: Readonly<Record<SessionKnowledgeCategory, string>> = {
  goal: "目标与约束",
  decision: "关键决策",
  architecture: "架构与代码",
  finding: "排查与发现",
  artifact: "产出与改动",
  todo: "待办与未决",
};

export interface SessionKnowledgeMessageInput {
  readonly id?: string | undefined;
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly createdAt?: string | undefined;
}

export interface SessionKnowledgeCompactRequest {
  readonly threadId: string;
  readonly threadTitle?: string | undefined;
  readonly workspaceRoot?: string | undefined;
  readonly ollamaUrl?: string | undefined;
  readonly model?: string | undefined;
  readonly messages: ReadonlyArray<SessionKnowledgeMessageInput>;
  readonly workHighlights?: ReadonlyArray<string> | undefined;
  readonly pendingItems?: ReadonlyArray<string> | undefined;
  readonly annotationSummary?: string | undefined;
  readonly forkReason?: string | undefined;
  readonly usedTokensBefore?: number | undefined;
  readonly callCount?: number | undefined;
  readonly incrementalFromIndex?: number | undefined;
}

export interface SessionKnowledgeEntry {
  readonly id: string;
  readonly category: SessionKnowledgeCategory;
  readonly title: string;
  readonly summary: string;
  readonly content: string;
  readonly keywords: ReadonlyArray<string>;
  readonly files: ReadonlyArray<string>;
  readonly sourceRange: string;
  readonly updatedAt: string;
  readonly filePath: string;
}

export interface SessionKnowledgeCompactionRun {
  readonly id: string;
  readonly createdAt: string;
  readonly model: string | null;
  readonly source: "ollama" | "heuristic";
  readonly messageCount: number;
  readonly callCount: number;
  readonly usedTokensBefore: number | null;
  readonly chunksProcessed: number;
  readonly entriesAdded: number;
  readonly entriesUpdated: number;
  readonly fallbackReason?: string | undefined;
}

export interface SessionKnowledgeBase {
  readonly threadId: string;
  readonly threadTitle: string;
  readonly workspaceRoot: string | null;
  readonly indexPath: string;
  readonly updatedAt: string;
  readonly overview: string;
  readonly activeState: string;
  readonly compactionCount: number;
  readonly lastCompactedMessageCount: number;
  readonly history: ReadonlyArray<SessionKnowledgeCompactionRun>;
  readonly entries: ReadonlyArray<SessionKnowledgeEntry>;
}

export interface SessionKnowledgeListItem {
  readonly threadId: string;
  readonly threadTitle: string;
  readonly overview: string;
  readonly entryCount: number;
  readonly compactionCount: number;
  readonly updatedAt: string;
  readonly indexPath: string;
}

export interface SessionKnowledgeSearchRequest {
  readonly query?: string | undefined;
  readonly category?: SessionKnowledgeCategory | "all" | undefined;
  readonly threadId?: string | undefined;
  readonly limit?: number | undefined;
}

export interface SessionKnowledgeSearchHit {
  readonly threadId: string;
  readonly threadTitle: string;
  readonly entry: SessionKnowledgeEntry;
  readonly score: number;
}

export interface DistilledEntryDraft {
  readonly category: SessionKnowledgeCategory;
  readonly title: string;
  readonly summary: string;
  readonly content: string;
  readonly keywords: ReadonlyArray<string>;
  readonly files: ReadonlyArray<string>;
  readonly sourceRange: string;
}

export interface DistilledChunkResult {
  readonly overview: string;
  readonly activeState: string;
  readonly entries: ReadonlyArray<DistilledEntryDraft>;
}

export interface ConversationChunk {
  readonly chunkIndex: number;
  readonly totalChunks: number;
  readonly startIndex: number;
  readonly endIndex: number;
  readonly messages: ReadonlyArray<SessionKnowledgeMessageInput>;
}

const DEFAULT_MAX_CHUNK_CHARS = 7_500;
const MAX_CHUNKS_PER_COMPACTION = 10;
const MAX_MESSAGE_CHARS = 2_400;
const EMBEDDING_MODEL_PATTERN = /(?:embed|bge-|mxbai|rerank|minilm)/i;
const FILE_PATH_REGEX =
  /(?:\/[\w.@+-]+(?:\/[\w.@+-]+)+|(?:apps|packages|src|docs|scripts|tests?)\/[\w./@+-]+\.[a-zA-Z0-9]{1,8})/g;

function stableHexHash(input: string, length = 8): string {
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const hex =
    (h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0");
  return hex.slice(0, length);
}

function joinPosixOrLocal(dir: string, fileName: string): string {
  const trimmed = dir.replace(/\/+$/, "");
  return trimmed.length > 0 ? `${trimmed}/${fileName}` : fileName;
}

function clipText(value: string, maxChars: number): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxChars) return normalized;
  return `${normalized.slice(0, maxChars - 1)}…`;
}

function clipMultiline(value: string, maxChars: number): string {
  const normalized = value.replace(/\r\n/g, "\n").trim();
  if (normalized.length <= maxChars) return normalized;
  return `${normalized.slice(0, maxChars - 1)}…`;
}

export function sanitizeThreadIdForPath(threadId: string): string {
  const cleaned = threadId.trim().replace(/[^a-zA-Z0-9._-]/g, "_");
  if (!cleaned || cleaned === "." || cleaned === "..") {
    return `thread_${stableHexHash(threadId || "empty", 12)}`;
  }
  return cleaned.slice(0, 120);
}

function normalizeCategory(raw: unknown): SessionKnowledgeCategory {
  const text = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (
    text === "goal" ||
    text === "goals" ||
    text === "requirement" ||
    text === "constraint" ||
    text.includes("目标") ||
    text.includes("约束") ||
    text.includes("需求")
  ) {
    return "goal";
  }
  if (
    text === "decision" ||
    text === "decisions" ||
    text.includes("决策") ||
    text.includes("选型") ||
    text.includes("方案")
  ) {
    return "decision";
  }
  if (
    text === "architecture" ||
    text === "code" ||
    text === "design" ||
    text.includes("架构") ||
    text.includes("代码") ||
    text.includes("模块")
  ) {
    return "architecture";
  }
  if (
    text === "finding" ||
    text === "findings" ||
    text === "bug" ||
    text === "debug" ||
    text.includes("排查") ||
    text.includes("发现") ||
    text.includes("根因") ||
    text.includes("问题")
  ) {
    return "finding";
  }
  if (
    text === "artifact" ||
    text === "artifacts" ||
    text === "output" ||
    text === "change" ||
    text.includes("产出") ||
    text.includes("改动") ||
    text.includes("文件") ||
    text.includes("命令")
  ) {
    return "artifact";
  }
  if (
    text === "todo" ||
    text === "todos" ||
    text === "next" ||
    text === "open" ||
    text.includes("待办") ||
    text.includes("未决") ||
    text.includes("后续")
  ) {
    return "todo";
  }
  return "finding";
}

function extractFilePaths(text: string): ReadonlyArray<string> {
  const matches = text.match(FILE_PATH_REGEX) ?? [];
  const unique = new Set<string>();
  for (const match of matches) {
    const cleaned = match.replace(/[),.;:`'"]+$/, "");
    if (cleaned.length >= 4 && cleaned.length <= 240) {
      unique.add(cleaned);
    }
    if (unique.size >= 16) break;
  }
  return [...unique];
}

function normalizeStringList(
  raw: unknown,
  maxItems: number,
  maxItemChars: number,
): ReadonlyArray<string> {
  if (!Array.isArray(raw)) return [];
  const unique = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const cleaned = clipText(item, maxItemChars);
    if (cleaned.length > 0) unique.add(cleaned);
    if (unique.size >= maxItems) break;
  }
  return [...unique];
}

export function chunkConversationMessages(
  messages: ReadonlyArray<SessionKnowledgeMessageInput>,
  maxChunkChars = DEFAULT_MAX_CHUNK_CHARS,
  startOrdinalOffset = 0,
): ReadonlyArray<ConversationChunk> {
  const clean = messages
    .map((message) => ({
      ...message,
      text: clipMultiline(message.text, MAX_MESSAGE_CHARS),
    }))
    .filter((message) => message.text.length > 0);

  if (clean.length === 0) return [];

  const rawChunks: Array<{
    startIndex: number;
    endIndex: number;
    messages: SessionKnowledgeMessageInput[];
  }> = [];
  let current: SessionKnowledgeMessageInput[] = [];
  let currentStart = 0;
  let currentChars = 0;

  for (let i = 0; i < clean.length; i += 1) {
    const item = clean[i]!;
    const cost = item.text.length + 32;
    if (current.length > 0 && currentChars + cost > maxChunkChars) {
      rawChunks.push({
        startIndex: startOrdinalOffset + currentStart + 1,
        endIndex: startOrdinalOffset + i,
        messages: current,
      });
      current = [item];
      currentStart = i;
      currentChars = cost;
    } else {
      current.push(item);
      currentChars += cost;
    }
  }
  if (current.length > 0) {
    rawChunks.push({
      startIndex: startOrdinalOffset + currentStart + 1,
      endIndex: startOrdinalOffset + clean.length,
      messages: current,
    });
  }

  let selected = rawChunks;
  if (rawChunks.length > MAX_CHUNKS_PER_COMPACTION) {
    const first = rawChunks[0]!;
    const tailCount = MAX_CHUNKS_PER_COMPACTION - 1;
    selected = [first, ...rawChunks.slice(-tailCount)];
  }

  return selected.map((chunk, index) => ({
    chunkIndex: index,
    totalChunks: selected.length,
    startIndex: chunk.startIndex,
    endIndex: chunk.endIndex,
    messages: chunk.messages,
  }));
}

export function buildDistillChunkPrompt(input: {
  readonly threadTitle: string;
  readonly workspaceRoot: string | null;
  readonly chunk: ConversationChunk;
  readonly workHighlights?: ReadonlyArray<string> | undefined;
  readonly pendingItems?: ReadonlyArray<string> | undefined;
  readonly annotationSummary?: string | undefined;
  readonly forkReason?: string | undefined;
}): { readonly system: string; readonly user: string } {
  const system = [
    "你是编程会话「知识库蒸馏器」。你的任务是把一段历史编程对话打散、归类，提炼成可被后续轻量会话按需加载的原子知识卡片。",
    "请严格只输出一个合法 JSON 对象，不要输出任何额外说明或 Markdown 代码块，结构如下：",
    "{",
    '  "overview": "1-2句概括当前阶段背景与主线进展",',
    '  "activeState": "1句话说明最近做到哪一步、当前阻塞或下一步",',
    '  "entries": [',
    "    {",
    '      "category": "goal | decision | architecture | finding | artifact | todo",',
    '      "title": "简短明确的知识条目标题（不超过28字）",',
    '      "summary": "一句话索引摘要，用于极简目录让后续Agent判断是否需要按需展开（不超过60字）",',
    '      "content": "完整精炼的知识正文：保留具体结论、关键代码路径、命令、参数、踩坑原因，不要空话（100-450字）",',
    '      "keywords": ["关键词1", "关键词2", "关键词3"],',
    '      "files": ["相关文件路径（若有）"]',
    "    }",
    "  ]",
    "}",
    "归类规范：",
    "- goal: 用户核心目标、验收标准、硬性限制",
    "- decision: 已确定的技术方案、选型取舍、被否决的路径",
    "- architecture: 核心模块结构、函数/接口/数据流关系",
    "- finding: 根因定位、实测数据、报错分析、环境特征",
    "- artifact: 已改动文件、新增脚本/文档、验证通过的命令",
    "- todo: 未完成事项、待用户确认的决策、已知遗留问题",
    "每段提炼 3-8 条高信息密度卡片，全部使用简体中文，绝不编造未出现的事实。",
  ].join("\n");

  const lines: string[] = [];
  lines.push(`会话标题：${clipText(input.threadTitle || "未命名会话", 140)}`);
  if (input.workspaceRoot) {
    lines.push(`工作区：${input.workspaceRoot}`);
  }
  lines.push(
    `当前分块：第 ${input.chunk.chunkIndex + 1}/${input.chunk.totalChunks} 块（消息 #${input.chunk.startIndex} ~ #${input.chunk.endIndex}）`,
  );
  if (input.forkReason?.trim()) {
    lines.push(`分支背景：${clipText(input.forkReason, 220)}`);
  }
  if (input.annotationSummary?.trim()) {
    lines.push(`人工标注：${clipText(input.annotationSummary, 220)}`);
  }
  if (input.chunk.chunkIndex === input.chunk.totalChunks - 1) {
    if (input.workHighlights && input.workHighlights.length > 0) {
      lines.push("关键产出/文件变更：");
      for (const item of input.workHighlights.slice(0, 12)) {
        lines.push(`- ${clipText(item, 180)}`);
      }
    }
    if (input.pendingItems && input.pendingItems.length > 0) {
      lines.push("当前待确认/挂起项：");
      for (const item of input.pendingItems.slice(0, 6)) {
        lines.push(`- ${clipText(item, 180)}`);
      }
    }
  }
  lines.push("");
  lines.push("历史对话内容：");
  for (let i = 0; i < input.chunk.messages.length; i += 1) {
    const msg = input.chunk.messages[i]!;
    const label = msg.role === "user" ? "用户" : "助手";
    const msgNo = input.chunk.startIndex + i;
    lines.push(`[#${msgNo} ${label}] ${msg.text}`);
  }

  return {
    system,
    user: lines.join("\n"),
  };
}

export function parseDistilledChunkJson(
  rawContent: string,
  sourceRange: string,
): DistilledChunkResult | null {
  const withoutThink = rawContent.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const unfenced = withoutThink
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  const start = unfenced.indexOf("{");
  const end = unfenced.lastIndexOf("}");
  if (start < 0 || end <= start) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(unfenced.slice(start, end + 1));
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return null;
  }

  const obj = parsed as Record<string, unknown>;
  const rawEntries = Array.isArray(obj.entries)
    ? obj.entries
    : Array.isArray(obj.items)
      ? obj.items
      : Array.isArray(obj.cards)
        ? obj.cards
        : [];

  const entries: DistilledEntryDraft[] = [];
  for (const raw of rawEntries) {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) continue;
    const rec = raw as Record<string, unknown>;
    const title = typeof rec.title === "string" ? clipText(rec.title, 48) : "";
    const content =
      typeof rec.content === "string"
        ? clipMultiline(rec.content, 1_400)
        : typeof rec.details === "string"
          ? clipMultiline(rec.details, 1_400)
          : "";
    const summary =
      typeof rec.summary === "string" && rec.summary.trim().length > 0
        ? clipText(rec.summary, 110)
        : clipText(content || title, 110);
    if (!title && !content) continue;
    const category = normalizeCategory(rec.category ?? rec.type);
    const extractedFiles = extractFilePaths(`${title}\n${summary}\n${content}`);
    const declaredFiles = normalizeStringList(rec.files, 12, 220);
    const files = [...new Set([...declaredFiles, ...extractedFiles])].slice(0, 16);
    const keywords = normalizeStringList(rec.keywords ?? rec.tags, 8, 32);
    entries.push({
      category,
      title: title || clipText(summary, 28) || SESSION_KB_CATEGORY_LABELS[category],
      summary,
      content: content || summary,
      keywords,
      files,
      sourceRange,
    });
  }

  if (entries.length === 0) return null;

  const overview =
    typeof obj.overview === "string" && obj.overview.trim().length > 0
      ? clipText(obj.overview, 260)
      : "";
  const activeState =
    typeof obj.activeState === "string" && obj.activeState.trim().length > 0
      ? clipText(obj.activeState, 220)
      : "";

  return {
    overview,
    activeState,
    entries,
  };
}

export function buildHeuristicKnowledgeDistillation(
  request: SessionKnowledgeCompactRequest,
): DistilledChunkResult {
  const messages = request.messages.filter((msg) => msg.text.trim().length > 0);
  const userMessages = messages.filter((msg) => msg.role === "user");
  const assistantMessages = messages.filter((msg) => msg.role === "assistant");
  const sourceRange = messages.length > 0 ? `#1-#${messages.length}` : "#0";
  const entries: DistilledEntryDraft[] = [];

  if (userMessages.length > 0) {
    const firstGoal = userMessages[0]!.text.trim();
    const followUps = userMessages.slice(-3).map((m) => `- ${clipText(m.text, 240)}`);
    entries.push({
      category: "goal",
      title: clipText(request.threadTitle || firstGoal, 28) || "会话核心目标",
      summary: clipText(firstGoal, 80),
      content: [
        `初始诉求：${clipMultiline(firstGoal, 600)}`,
        followUps.length > 1 ? `\n近期追问与补充：\n${followUps.join("\n")}` : "",
        request.forkReason?.trim() ? `\n分支原因：${request.forkReason.trim()}` : "",
      ]
        .filter(Boolean)
        .join("\n"),
      keywords: ["目标", "需求", "约束"],
      files: extractFilePaths(userMessages.map((m) => m.text).join("\n")),
      sourceRange,
    });
  }

  if (request.workHighlights && request.workHighlights.length > 0) {
    const highlightsText = request.workHighlights
      .slice(0, 20)
      .map((item) => `- ${item}`)
      .join("\n");
    entries.push({
      category: "artifact",
      title: "历史文件改动与阶段产出",
      summary: clipText(request.workHighlights.slice(0, 3).join("；"), 90),
      content: highlightsText,
      keywords: ["产出", "文件变更", "改动"],
      files: extractFilePaths(highlightsText),
      sourceRange,
    });
  }

  if (assistantMessages.length > 0) {
    const step = Math.max(1, Math.ceil(assistantMessages.length / 3));
    for (let idx = 0; idx < assistantMessages.length; idx += step) {
      const slice = assistantMessages.slice(idx, idx + step);
      const combined = slice.map((m) => clipMultiline(m.text, 480)).join("\n\n---\n\n");
      const firstLine =
        slice[0]!.text.split("\n").find((l) => l.trim().length > 4) ?? slice[0]!.text;
      const isLast = idx + step >= assistantMessages.length;
      entries.push({
        category: isLast ? "decision" : "finding",
        title:
          clipText(firstLine.replace(/^[#*\-\s]+/, ""), 28) ||
          `阶段结论 ${Math.floor(idx / step) + 1}`,
        summary: clipText(firstLine.replace(/^[#*\-\s]+/, ""), 90),
        content: clipMultiline(combined, 1_300),
        keywords: isLast ? ["结论", "方案", "进展"] : ["排查", "分析", "记录"],
        files: extractFilePaths(combined),
        sourceRange: `assistant #${idx + 1}-#${idx + slice.length}`,
      });
    }
  }

  if (request.pendingItems && request.pendingItems.length > 0) {
    entries.push({
      category: "todo",
      title: "当前挂起与待办事项",
      summary: clipText(request.pendingItems.join("；"), 90),
      content: request.pendingItems.map((item) => `- ${item}`).join("\n"),
      keywords: ["待办", "确认", "下一步"],
      files: [],
      sourceRange,
    });
  }

  if (request.annotationSummary?.trim()) {
    entries.push({
      category: "decision",
      title: "人工标注与补充说明",
      summary: clipText(request.annotationSummary, 90),
      content: request.annotationSummary.trim(),
      keywords: ["标注", "说明"],
      files: extractFilePaths(request.annotationSummary),
      sourceRange: "annotation",
    });
  }

  const latestUser = userMessages[userMessages.length - 1]?.text ?? "";
  const latestAssistant = assistantMessages[assistantMessages.length - 1]?.text ?? "";
  return {
    overview: clipText(
      `${request.threadTitle || "当前会话"}：已从 ${messages.length} 条历史消息归类为 ${entries.length} 条知识卡片。`,
      220,
    ),
    activeState: clipText(
      latestAssistant
        ? `最近进展：${latestAssistant}`
        : latestUser
          ? `最近诉求：${latestUser}`
          : "会话已压缩为知识库，可继续新任务。",
      200,
    ),
    entries,
  };
}

function normalizeTitleKey(category: SessionKnowledgeCategory, title: string): string {
  const normalized = title
    .toLowerCase()
    .replace(/[\s\-_—:：,，.。/\\()（）【】[\]]+/g, "")
    .trim();
  return `${category}::${normalized}`;
}

function makeEntryId(category: SessionKnowledgeCategory, title: string, salt = ""): string {
  return `${category}-${stableHexHash(`${category}|${title}|${salt}`, 8)}`;
}

export function mergeKnowledgeEntries(
  existingEntries: ReadonlyArray<SessionKnowledgeEntry>,
  incomingDrafts: ReadonlyArray<DistilledEntryDraft>,
  nowIso: string,
  entriesDir: string,
): {
  readonly entries: ReadonlyArray<SessionKnowledgeEntry>;
  readonly added: number;
  readonly updated: number;
} {
  const byKey = new Map<string, SessionKnowledgeEntry>();
  const usedIds = new Set<string>();
  for (const entry of existingEntries) {
    byKey.set(normalizeTitleKey(entry.category, entry.title), entry);
    usedIds.add(entry.id);
  }

  let added = 0;
  let updated = 0;

  for (const draft of incomingDrafts) {
    const key = normalizeTitleKey(draft.category, draft.title);
    const prev = byKey.get(key);
    if (prev) {
      const mergedContent =
        prev.content.includes(draft.content) || draft.content.length < prev.content.length * 0.5
          ? prev.content
          : draft.content.includes(prev.content)
            ? draft.content
            : clipMultiline(
                `${prev.content}\n\n【更新 ${draft.sourceRange}】\n${draft.content}`,
                2_200,
              );
      const mergedKeywords = [...new Set([...prev.keywords, ...draft.keywords])].slice(0, 12);
      const mergedFiles = [...new Set([...prev.files, ...draft.files])].slice(0, 20);
      byKey.set(key, {
        ...prev,
        summary: draft.summary || prev.summary,
        content: mergedContent,
        keywords: mergedKeywords,
        files: mergedFiles,
        sourceRange: draft.sourceRange || prev.sourceRange,
        updatedAt: nowIso,
        filePath: joinPosixOrLocal(entriesDir, `${prev.id}.md`),
      });
      updated += 1;
    } else {
      let id = makeEntryId(draft.category, draft.title);
      let attempt = 1;
      while (usedIds.has(id)) {
        id = makeEntryId(draft.category, draft.title, String(attempt++));
      }
      usedIds.add(id);
      byKey.set(key, {
        id,
        category: draft.category,
        title: draft.title,
        summary: draft.summary,
        content: draft.content,
        keywords: draft.keywords,
        files: draft.files,
        sourceRange: draft.sourceRange,
        updatedAt: nowIso,
        filePath: joinPosixOrLocal(entriesDir, `${id}.md`),
      });
      added += 1;
    }
  }

  const categoryOrder = new Map(SESSION_KB_CATEGORIES.map((cat, idx) => [cat, idx]));
  const entries = [...byKey.values()].toSorted((a, b) => {
    const catDiff = (categoryOrder.get(a.category) ?? 99) - (categoryOrder.get(b.category) ?? 99);
    if (catDiff !== 0) return catDiff;
    return b.updatedAt.localeCompare(a.updatedAt) || a.title.localeCompare(b.title);
  });

  return { entries, added, updated };
}

export function renderKnowledgeEntryMarkdown(
  entry: SessionKnowledgeEntry,
  kbMeta: { readonly threadId: string; readonly threadTitle: string },
): string {
  const lines: string[] = [
    "---",
    `id: ${entry.id}`,
    `category: ${entry.category}`,
    `category_label: ${SESSION_KB_CATEGORY_LABELS[entry.category]}`,
    `thread_id: ${kbMeta.threadId}`,
    `source_range: "${entry.sourceRange.replace(/"/g, '\\"')}"`,
    `updated_at: ${entry.updatedAt}`,
    `keywords: [${entry.keywords.map((k) => JSON.stringify(k)).join(", ")}]`,
    "---",
    "",
    `# [${SESSION_KB_CATEGORY_LABELS[entry.category]}] ${entry.title}`,
    "",
    `> 摘要：${entry.summary}`,
    `> 所属会话：${kbMeta.threadTitle} (${kbMeta.threadId})`,
    "",
    "## 详细内容",
    "",
    entry.content,
  ];
  if (entry.files.length > 0) {
    lines.push("", "## 相关文件 / 路径", "");
    for (const file of entry.files) {
      lines.push(`- \`${file}\``);
    }
  }
  lines.push("");
  return lines.join("\n");
}

export function renderKnowledgeIndexMarkdown(kb: SessionKnowledgeBase): string {
  const lines: string[] = [
    `# 会话知识库索引 — ${kb.threadTitle}`,
    "",
    `- **Thread ID**: \`${kb.threadId}\``,
    `- **更新时间**: ${kb.updatedAt}`,
    `- **累计压缩次数**: ${kb.compactionCount} 次（共 ${kb.entries.length} 条知识卡片）`,
    `- **核心概览**: ${kb.overview}`,
    `- **当前状态**: ${kb.activeState}`,
    "",
    "> **按需加载说明**：本文件仅保留轻量目录。若需要某一条目的具体代码、命令或论证细节，请直接读取对应条目的绝对路径文件。",
    "",
  ];

  for (const category of SESSION_KB_CATEGORIES) {
    const items = kb.entries.filter((entry) => entry.category === category);
    if (items.length === 0) continue;
    lines.push(`## ${SESSION_KB_CATEGORY_LABELS[category]} (${category})`);
    for (const entry of items) {
      const kw = entry.keywords.length > 0 ? ` [${entry.keywords.slice(0, 4).join(", ")}]` : "";
      lines.push(
        `- **\`${entry.id}\` ${entry.title}**${kw}：${entry.summary} → \`${entry.filePath}\``,
      );
    }
    lines.push("");
  }

  return lines.join("\n");
}

export function searchKnowledgeEntries(
  kbs: ReadonlyArray<SessionKnowledgeBase>,
  request: SessionKnowledgeSearchRequest,
): ReadonlyArray<SessionKnowledgeSearchHit> {
  const query = (request.query ?? "").trim().toLowerCase();
  const tokens = query
    .split(/[\s,，;；/]+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  const categoryFilter = request.category && request.category !== "all" ? request.category : null;
  const threadFilter = request.threadId?.trim() || null;
  const limit = Math.max(1, Math.min(50, request.limit ?? 15));

  const hits: SessionKnowledgeSearchHit[] = [];

  for (const kb of kbs) {
    if (threadFilter && kb.threadId !== threadFilter) continue;
    for (const entry of kb.entries) {
      if (categoryFilter && entry.category !== categoryFilter) continue;
      let score = 0;
      if (tokens.length === 0) {
        score = 1;
      } else {
        const titleLower = entry.title.toLowerCase();
        const summaryLower = entry.summary.toLowerCase();
        const contentLower = entry.content.toLowerCase();
        const keywordsLower = entry.keywords.join(" ").toLowerCase();
        const filesLower = entry.files.join(" ").toLowerCase();
        const idLower = entry.id.toLowerCase();

        for (const token of tokens) {
          if (idLower.includes(token)) score += 10;
          if (titleLower.includes(token)) score += 6;
          if (keywordsLower.includes(token)) score += 5;
          if (filesLower.includes(token)) score += 4;
          if (summaryLower.includes(token)) score += 3;
          if (contentLower.includes(token)) score += 1.5;
        }
      }
      if (score > 0) {
        hits.push({
          threadId: kb.threadId,
          threadTitle: kb.threadTitle,
          entry,
          score,
        });
      }
    }
  }

  return hits
    .toSorted(
      (a, b) =>
        b.score - a.score ||
        b.entry.updatedAt.localeCompare(a.entry.updatedAt) ||
        a.entry.title.localeCompare(b.entry.title),
    )
    .slice(0, limit);
}

function parseManifestJson(raw: string): SessionKnowledgeBase | null {
  try {
    const parsed = JSON.parse(raw) as SessionKnowledgeBase;
    if (!parsed || typeof parsed.threadId !== "string" || !Array.isArray(parsed.entries)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

const readManifestFromDir = Effect.fn("readManifestFromDir")(function* (threadDir: string) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const raw = yield* fs
    .readFileString(pathService.join(threadDir, "manifest.json"))
    .pipe(Effect.option);
  if (Option.isNone(raw)) return null;
  return parseManifestJson(raw.value);
});

const persistKnowledgeBase = Effect.fn("persistKnowledgeBase")(function* (
  stateDir: string,
  kb: SessionKnowledgeBase,
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const threadDir = pathService.join(stateDir, "session-kb", sanitizeThreadIdForPath(kb.threadId));
  const entriesDir = pathService.join(threadDir, "entries");
  yield* fs.makeDirectory(entriesDir, { recursive: true, mode: 0o700 });

  yield* Effect.forEach(
    kb.entries,
    (entry) =>
      fs.writeFileString(
        entry.filePath,
        renderKnowledgeEntryMarkdown(entry, {
          threadId: kb.threadId,
          threadTitle: kb.threadTitle,
        }),
      ),
    { concurrency: 6 },
  );

  yield* fs.writeFileString(kb.indexPath, renderKnowledgeIndexMarkdown(kb));
  yield* fs.writeFileString(
    pathService.join(threadDir, "manifest.json"),
    JSON.stringify(kb, null, 2),
  );
});

const listAllKnowledgeBases = Effect.fn("listAllKnowledgeBases")(function* (stateDir: string) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const rootDir = pathService.join(stateDir, "session-kb");
  const names = yield* fs.readDirectory(rootDir).pipe(Effect.orElseSucceed(() => [] as string[]));
  const loaded = yield* Effect.forEach(
    names,
    (name) => readManifestFromDir(pathService.join(rootDir, name)),
    { concurrency: 6 },
  );
  return loaded
    .filter((item): item is SessionKnowledgeBase => item !== null)
    .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));
});

const discoverOllamaModel = Effect.fn("discoverOllamaModel")(function* (
  baseUrl: string,
  requestedModel?: string,
) {
  const explicit = requestedModel?.trim();
  if (explicit && explicit !== "auto" && explicit !== "local-only") {
    return { ok: true as const, model: explicit };
  }
  const httpClient = yield* HttpClient.HttpClient;
  const responseOpt = yield* httpClient
    .get(`${baseUrl}/api/tags`)
    .pipe(Effect.timeout(Duration.millis(2_500)), Effect.option);
  if (Option.isNone(responseOpt)) {
    return { ok: false as const, model: null, error: `本地 Ollama 不可达 (${baseUrl})` };
  }
  const response = responseOpt.value;
  if (response.status < 200 || response.status >= 300) {
    return {
      ok: false as const,
      model: null,
      error: `Ollama returned HTTP ${response.status}`,
    };
  }
  const rawJson = yield* response.json.pipe(Effect.option);
  if (Option.isNone(rawJson) || typeof rawJson.value !== "object" || rawJson.value === null) {
    return { ok: false as const, model: null, error: "Ollama /api/tags 返回格式无效" };
  }
  const raw = rawJson.value as { readonly models?: ReadonlyArray<Record<string, unknown>> };
  const models: LocalBriefModelInfo[] = [];
  for (const entry of raw.models ?? []) {
    const name =
      typeof entry.name === "string"
        ? entry.name.trim()
        : typeof entry.model === "string"
          ? entry.model.trim()
          : "";
    if (!name) continue;
    const details =
      typeof entry.details === "object" && entry.details !== null
        ? (entry.details as Record<string, unknown>)
        : null;
    models.push({
      name,
      sizeBytes:
        typeof entry.size === "number" && Number.isFinite(entry.size) ? entry.size : null,
      parameterSize:
        typeof details?.parameter_size === "string" ? details.parameter_size.trim() : null,
      family: typeof details?.family === "string" ? details.family.trim() : null,
      isEmbedding: EMBEDDING_MODEL_PATTERN.test(name),
    });
  }
  const recommended = selectRecommendedOllamaModel(models);
  if (!recommended) {
    return { ok: false as const, model: null, error: "本地 Ollama 未检测到可用小模型" };
  }
  return { ok: true as const, model: recommended };
});

const callOllamaDistillChunk = Effect.fn("callOllamaDistillChunk")(function* (
  baseUrl: string,
  model: string,
  prompt: { readonly system: string; readonly user: string },
  sourceRange: string,
) {
  const httpClient = yield* HttpClient.HttpClient;
  const req = HttpClientRequest.post(`${baseUrl}/api/chat`).pipe(
    HttpClientRequest.bodyJsonUnsafe({
      model,
      stream: false,
      think: false,
      format: "json",
      options: {
        temperature: 0.15,
        num_predict: 1400,
      },
      messages: [
        { role: "system", content: prompt.system },
        { role: "user", content: prompt.user },
      ],
    }),
  );
  const response = yield* httpClient
    .execute(req)
    .pipe(Effect.timeout(Duration.seconds(60)));
  if (response.status < 200 || response.status >= 300) {
    return null;
  }
  const payloadJson = yield* response.json;
  const payload = payloadJson as {
    readonly message?: { readonly content?: unknown };
    readonly response?: unknown;
  };
  const rawContent =
    typeof payload.message?.content === "string"
      ? payload.message.content
      : typeof payload.response === "string"
        ? payload.response
        : "";
  return parseDistilledChunkJson(rawContent, sourceRange);
});

const compactThreadToKnowledgeBase = Effect.fn("compactThreadToKnowledgeBase")(function* (
  stateDir: string,
  request: SessionKnowledgeCompactRequest,
) {
  const pathService = yield* Path.Path;
  const nowMillis = yield* Clock.currentTimeMillis;
  const nowIso = DateTime.formatIso(DateTime.makeUnsafe(nowMillis));

  const threadDir = pathService.join(
    stateDir,
    "session-kb",
    sanitizeThreadIdForPath(request.threadId),
  );
  const entriesDir = pathService.join(threadDir, "entries");
  const indexPath = pathService.join(threadDir, "INDEX.md");
  const existing = yield* readManifestFromDir(threadDir);

  const threadTitle = request.threadTitle?.trim() || existing?.threadTitle || "未命名会话";
  const workspaceRoot = request.workspaceRoot?.trim() || existing?.workspaceRoot || null;

  const incrementalStart =
    typeof request.incrementalFromIndex === "number" &&
    request.incrementalFromIndex > 0 &&
    request.incrementalFromIndex < request.messages.length &&
    existing !== null
      ? request.incrementalFromIndex
      : 0;
  const targetMessages = request.messages.slice(incrementalStart);
  const chunks = chunkConversationMessages(
    targetMessages,
    DEFAULT_MAX_CHUNK_CHARS,
    incrementalStart,
  );

  const requestedModel = request.model?.trim();
  const baseUrl =
    normalizeLocalOllamaBaseUrl(request.ollamaUrl) ?? DEFAULT_LOCAL_OLLAMA_BASE_URL;

  let usedSource: "ollama" | "heuristic" = "heuristic";
  let usedModel: string | null = null;
  let fallbackReason: string | undefined;
  const collectedDrafts: DistilledEntryDraft[] = [];
  let latestOverview = "";
  let latestActiveState = "";
  let chunksProcessed = 0;

  if (requestedModel !== "local-only" && chunks.length > 0) {
    const discovered = yield* discoverOllamaModel(baseUrl, requestedModel);
    if (discovered.ok && discovered.model) {
      usedModel = discovered.model;
      for (const chunk of chunks) {
        const prompt = buildDistillChunkPrompt({
          threadTitle,
          workspaceRoot,
          chunk,
          workHighlights: request.workHighlights,
          pendingItems: request.pendingItems,
          annotationSummary: request.annotationSummary,
          forkReason: request.forkReason,
        });
        const sourceRange = `#${chunk.startIndex}-#${chunk.endIndex}`;
        const distilledOpt = yield* callOllamaDistillChunk(
          baseUrl,
          usedModel,
          prompt,
          sourceRange,
        ).pipe(Effect.option);
        if (Option.isSome(distilledOpt) && distilledOpt.value !== null) {
          const distilled = distilledOpt.value;
          collectedDrafts.push(...distilled.entries);
          if (distilled.overview) latestOverview = distilled.overview;
          if (distilled.activeState) latestActiveState = distilled.activeState;
          chunksProcessed += 1;
        }
      }
      if (collectedDrafts.length > 0) {
        usedSource = "ollama";
      } else {
        fallbackReason = `小模型 ${usedModel} 未返回可解析的 JSON 知识卡片，已自动降级为本地结构化归类`;
      }
    } else {
      fallbackReason = discovered.error
        ? `${discovered.error}，已自动降级为本地结构化归类`
        : "未检测到本地 Ollama 小模型，已自动降级为本地结构化归类";
    }
  }

  if (collectedDrafts.length === 0) {
    const heuristic = buildHeuristicKnowledgeDistillation({
      ...request,
      messages: targetMessages.length > 0 ? targetMessages : request.messages,
    });
    collectedDrafts.push(...heuristic.entries);
    if (!latestOverview) latestOverview = heuristic.overview;
    if (!latestActiveState) latestActiveState = heuristic.activeState;
    chunksProcessed = Math.max(1, chunks.length);
  }

  const merged = mergeKnowledgeEntries(
    existing?.entries ?? [],
    collectedDrafts,
    nowIso,
    entriesDir,
  );

  const run: SessionKnowledgeCompactionRun = {
    id: `cmp_${nowMillis.toString(36)}`,
    createdAt: nowIso,
    model: usedSource === "ollama" ? usedModel : null,
    source: usedSource,
    messageCount: request.messages.length,
    callCount: request.callCount ?? 0,
    usedTokensBefore:
      typeof request.usedTokensBefore === "number" && Number.isFinite(request.usedTokensBefore)
        ? Math.round(request.usedTokensBefore)
        : null,
    chunksProcessed,
    entriesAdded: merged.added,
    entriesUpdated: merged.updated,
    ...(fallbackReason ? { fallbackReason } : {}),
  };

  const kb: SessionKnowledgeBase = {
    threadId: request.threadId,
    threadTitle,
    workspaceRoot,
    indexPath,
    updatedAt: nowIso,
    overview:
      latestOverview ||
      existing?.overview ||
      `${threadTitle}：已归类沉淀 ${merged.entries.length} 条结构化知识卡片。`,
    activeState:
      latestActiveState ||
      existing?.activeState ||
      "历史上下文已压缩为知识库，后续轮次可按需引用对应条目。",
    compactionCount: (existing?.compactionCount ?? 0) + 1,
    lastCompactedMessageCount: request.messages.length,
    history: [...(existing?.history ?? []), run].slice(-20),
    entries: merged.entries,
  };

  yield* persistKnowledgeBase(stateDir, kb);
  return { ok: true as const, knowledgeBase: kb, run };
});

const layerCompactRoute = HttpRouter.add(
  "POST",
  SESSION_KB_COMPACT_PATH,
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const request = yield* HttpServerRequest.HttpServerRequest;
    const parsedBody = yield* request.json.pipe(Effect.option);
    if (
      Option.isNone(parsedBody) ||
      typeof parsedBody.value !== "object" ||
      parsedBody.value === null ||
      Array.isArray(parsedBody.value)
    ) {
      return HttpServerResponse.jsonUnsafe(
        { ok: false, error: "请求体必须是 JSON 对象。" },
        { status: 400 },
      );
    }
    const body = parsedBody.value as unknown as SessionKnowledgeCompactRequest;
    if (typeof body.threadId !== "string" || body.threadId.trim().length === 0) {
      return HttpServerResponse.jsonUnsafe(
        { ok: false, error: "缺少 threadId 参数。" },
        { status: 400 },
      );
    }
    if (!Array.isArray(body.messages) || body.messages.length === 0) {
      return HttpServerResponse.jsonUnsafe(
        { ok: false, error: "当前会话暂无可压缩的历史消息。" },
        { status: 400 },
      );
    }
    if (body.ollamaUrl && normalizeLocalOllamaBaseUrl(body.ollamaUrl) === null) {
      return HttpServerResponse.jsonUnsafe(
        { ok: false, error: "仅允许连接本机回环地址（127.0.0.1 / localhost）的 Ollama 服务。" },
        { status: 400 },
      );
    }

    const result = yield* compactThreadToKnowledgeBase(config.stateDir, body).pipe(
      Effect.catch((error) =>
        Effect.succeed({
          ok: false as const,
          error: error instanceof Error ? error.message : String(error),
        }),
      ),
    );
    return HttpServerResponse.jsonUnsafe(result, { status: result.ok ? 200 : 500 });
  }),
);

const layerThreadRoute = HttpRouter.add(
  "GET",
  SESSION_KB_THREAD_PATH,
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const pathService = yield* Path.Path;
    const request = yield* HttpServerRequest.HttpServerRequest;
    const threadId = Option.getOrUndefined(requestUrl(request))?.searchParams
      .get("threadId")
      ?.trim();
    if (!threadId) {
      return HttpServerResponse.jsonUnsafe(
        { ok: false, error: "缺少 threadId 查询参数。" },
        { status: 400 },
      );
    }
    const threadDir = pathService.join(
      config.stateDir,
      "session-kb",
      sanitizeThreadIdForPath(threadId),
    );
    const kb = yield* readManifestFromDir(threadDir);
    return HttpServerResponse.jsonUnsafe({ ok: true, knowledgeBase: kb }, { status: 200 });
  }),
);

const layerListRoute = HttpRouter.add(
  "GET",
  SESSION_KB_LIST_PATH,
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const all = yield* listAllKnowledgeBases(config.stateDir);
    const items: ReadonlyArray<SessionKnowledgeListItem> = all.map((kb) => ({
      threadId: kb.threadId,
      threadTitle: kb.threadTitle,
      overview: kb.overview,
      entryCount: kb.entries.length,
      compactionCount: kb.compactionCount,
      updatedAt: kb.updatedAt,
      indexPath: kb.indexPath,
    }));
    return HttpServerResponse.jsonUnsafe({ ok: true, items }, { status: 200 });
  }),
);

const layerSearchRoute = HttpRouter.add(
  "POST",
  SESSION_KB_SEARCH_PATH,
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const request = yield* HttpServerRequest.HttpServerRequest;
    const parsedBody = yield* request.json.pipe(Effect.option);
    const body =
      Option.isSome(parsedBody) &&
      typeof parsedBody.value === "object" &&
      parsedBody.value !== null &&
      !Array.isArray(parsedBody.value)
        ? (parsedBody.value as unknown as SessionKnowledgeSearchRequest)
        : {};
    const all = yield* listAllKnowledgeBases(config.stateDir);
    const hits = searchKnowledgeEntries(all, body);
    return HttpServerResponse.jsonUnsafe({ ok: true, hits }, { status: 200 });
  }),
);

const layerGetEntryRoute = HttpRouter.add(
  "GET",
  SESSION_KB_ENTRY_PATH,
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const pathService = yield* Path.Path;
    const request = yield* HttpServerRequest.HttpServerRequest;
    const params = Option.getOrUndefined(requestUrl(request))?.searchParams;
    const threadId = params?.get("threadId")?.trim();
    const entryId = params?.get("entryId")?.trim();
    if (!threadId || !entryId) {
      return HttpServerResponse.jsonUnsafe(
        { ok: false, error: "缺少 threadId 或 entryId 参数。" },
        { status: 400 },
      );
    }
    const kb = yield* readManifestFromDir(
      pathService.join(config.stateDir, "session-kb", sanitizeThreadIdForPath(threadId)),
    );
    const entry = kb?.entries.find((item) => item.id === entryId) ?? null;
    if (!kb || !entry) {
      return HttpServerResponse.jsonUnsafe(
        { ok: false, error: "未找到对应的知识库条目。" },
        { status: 404 },
      );
    }
    return HttpServerResponse.jsonUnsafe(
      {
        ok: true,
        threadId: kb.threadId,
        threadTitle: kb.threadTitle,
        entry,
        markdown: renderKnowledgeEntryMarkdown(entry, kb),
      },
      { status: 200 },
    );
  }),
);

const deleteKnowledgeEntryHandler = Effect.fn("deleteKnowledgeEntryHandler")(function* (
  threadId: string | undefined,
  entryId: string | undefined,
) {
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const cleanThreadId = threadId?.trim();
  const cleanEntryId = entryId?.trim();
  if (!cleanThreadId || !cleanEntryId) {
    return HttpServerResponse.jsonUnsafe(
      { ok: false, error: "缺少 threadId 或 entryId 参数。" },
      { status: 400 },
    );
  }
  const threadDir = pathService.join(
    config.stateDir,
    "session-kb",
    sanitizeThreadIdForPath(cleanThreadId),
  );
  const kb = yield* readManifestFromDir(threadDir);
  if (!kb) {
    return HttpServerResponse.jsonUnsafe(
      { ok: false, error: "未找到该会话的知识库。" },
      { status: 404 },
    );
  }
  const target = kb.entries.find((item) => item.id === cleanEntryId);
  if (!target) {
    return HttpServerResponse.jsonUnsafe(
      { ok: false, error: "未找到对应的知识条目。" },
      { status: 404 },
    );
  }
  const nowMillis = yield* Clock.currentTimeMillis;
  const updatedKb: SessionKnowledgeBase = {
    ...kb,
    updatedAt: DateTime.formatIso(DateTime.makeUnsafe(nowMillis)),
    entries: kb.entries.filter((item) => item.id !== cleanEntryId),
  };
  yield* fs.remove(target.filePath).pipe(Effect.ignore);
  yield* persistKnowledgeBase(config.stateDir, updatedKb).pipe(Effect.ignore);
  return HttpServerResponse.jsonUnsafe({ ok: true, knowledgeBase: updatedKb }, { status: 200 });
});

const layerDeleteEntryRoute = HttpRouter.add(
  "DELETE",
  SESSION_KB_ENTRY_PATH,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const params = Option.getOrUndefined(requestUrl(request))?.searchParams;
    return yield* deleteKnowledgeEntryHandler(
      params?.get("threadId") ?? undefined,
      params?.get("entryId") ?? undefined,
    );
  }),
);

const layerPostDeleteEntryRoute = HttpRouter.add(
  "POST",
  SESSION_KB_ENTRY_DELETE_PATH,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const parsedBody = yield* request.json.pipe(Effect.option);
    const body =
      Option.isSome(parsedBody) &&
      typeof parsedBody.value === "object" &&
      parsedBody.value !== null &&
      !Array.isArray(parsedBody.value)
        ? (parsedBody.value as { readonly threadId?: string; readonly entryId?: string })
        : {};
    return yield* deleteKnowledgeEntryHandler(body.threadId, body.entryId);
  }),
);

export const layerSessionKnowledgeRoutes = Layer.mergeAll(
  layerCompactRoute,
  layerThreadRoute,
  layerListRoute,
  layerSearchRoute,
  layerGetEntryRoute,
  layerDeleteEntryRoute,
  layerPostDeleteEntryRoute,
);
