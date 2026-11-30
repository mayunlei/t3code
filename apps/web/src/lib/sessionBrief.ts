import type {
  OrchestrationV2Checkpoint,
  OrchestrationV2ConversationMessage,
  OrchestrationV2PlanArtifact,
  OrchestrationV2Run,
  OrchestrationV2RuntimeRequest,
} from "@t3tools/contracts";

import { resolvePrimaryEnvironmentHttpUrl } from "../environments/primary";
import { SESSION_STATUS_PRESETS, type SessionAnnotationRecord } from "../sessionAnnotationsStore";

function resolveStatusPresetLabel(statusMarker: string | null | undefined): string | undefined {
  if (!statusMarker) return undefined;
  return SESSION_STATUS_PRESETS.find((preset) => preset.id === statusMarker)?.label ?? statusMarker;
}

export const DEFAULT_LOCAL_OLLAMA_URL = "http://127.0.0.1:11434";

export interface SessionBriefData {
  readonly oneLiner: string;
  readonly previousStatus: string;
  readonly userQuestion: string;
  readonly outputs: string;
  readonly decisionsNeeded: string;
}

export interface SessionBriefModelOption {
  readonly name: string;
  readonly sizeBytes: number | null;
  readonly parameterSize: string | null;
  readonly family: string | null;
  readonly isEmbedding: boolean;
}

export interface LocalBriefModelsResponse {
  readonly available: boolean;
  readonly baseUrl: string;
  readonly models: ReadonlyArray<SessionBriefModelOption>;
  readonly recommendedModel: string | null;
  readonly error?: string | undefined;
}

export interface SessionBriefProjection {
  readonly thread: {
    readonly id: string;
    readonly title: string;
  };
  readonly runs: ReadonlyArray<Pick<OrchestrationV2Run, "id" | "status">>;
  readonly messages: ReadonlyArray<
    Pick<
      OrchestrationV2ConversationMessage,
      "id" | "role" | "text" | "streaming" | "notification" | "workflowScript"
    >
  >;
  readonly runtimeRequests: ReadonlyArray<
    Pick<OrchestrationV2RuntimeRequest, "id" | "kind" | "status">
  >;
  readonly plans: ReadonlyArray<OrchestrationV2PlanArtifact>;
  readonly checkpoints: ReadonlyArray<Pick<OrchestrationV2Checkpoint, "id" | "status" | "files">>;
}

export interface SessionBriefDigest {
  readonly threadTitle: string;
  readonly statusLabel: string;
  readonly userQuestionHints: ReadonlyArray<string>;
  readonly recentMessages: ReadonlyArray<{
    readonly role: "user" | "assistant";
    readonly text: string;
  }>;
  readonly workHighlights: ReadonlyArray<string>;
  readonly pendingItems: ReadonlyArray<string>;
  readonly annotationSummary?: string | undefined;
  readonly annotationStatus?: string | undefined;
  readonly forkReason?: string | undefined;
  readonly messageCount: number;
}

function clipText(value: string, maxChars: number): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxChars) return normalized;
  return `${normalized.slice(0, maxChars - 1)}…`;
}

function visibleConversationMessages(
  projection: SessionBriefProjection,
): ReadonlyArray<{ readonly id: string; readonly role: "user" | "assistant"; readonly text: string; readonly streaming: boolean }> {
  const result: Array<{
    readonly id: string;
    readonly role: "user" | "assistant";
    readonly text: string;
    readonly streaming: boolean;
  }> = [];
  for (const message of projection.messages) {
    if (message.role !== "user" && message.role !== "assistant") continue;
    if (message.notification !== undefined || message.workflowScript === true) continue;
    const text = message.text.trim();
    if (!text) continue;
    result.push({
      id: message.id,
      role: message.role,
      text,
      streaming: message.streaming,
    });
  }
  return result;
}

function describeRunStatus(
  projection: SessionBriefProjection,
  pendingCount: number,
): string {
  if (pendingCount > 0) {
    return "等待你的审批或回复";
  }
  const latestRun = projection.runs[projection.runs.length - 1];
  if (!latestRun) {
    return projection.messages.length > 0 ? "已有历史对话，当前空闲" : "新建空白会话";
  }
  switch (latestRun.status) {
    case "running":
    case "queued":
      return "正在执行中";
    case "failed":
      return "最近一轮执行失败";
    case "cancelled":
      return "最近一轮已取消/中断";
    case "completed":
      return "上一轮已完成，等待继续或验收";
    default:
      return `当前状态：${latestRun.status}`;
  }
}

function extractPendingItems(projection: SessionBriefProjection): ReadonlyArray<string> {
  const items: string[] = [];
  for (const request of projection.runtimeRequests) {
    if (request.status !== "pending") continue;
    switch (request.kind) {
      case "user_input":
        items.push("待回答：助手正在等待你的选择或补充说明");
        break;
      case "command":
        items.push("待审批：有终端命令等待你的确认执行");
        break;
      case "file-change":
        items.push("待审批：有文件改动等待你的确认");
        break;
      case "file-read":
        items.push("待审批：有文件读取权限等待你的确认");
        break;
      case "permission":
        items.push("待审批：有权限请求等待你的确认");
        break;
      default:
        items.push(`待处理请求（${request.kind}）`);
        break;
    }
  }
  return items;
}

function extractModifiedFiles(projection: SessionBriefProjection): ReadonlyArray<string> {
  const byPath = new Map<string, { additions: number; deletions: number }>();
  for (const checkpoint of projection.checkpoints) {
    if (checkpoint.status !== "ready") continue;
    for (const file of checkpoint.files) {
      const existing = byPath.get(file.path) ?? { additions: 0, deletions: 0 };
      byPath.set(file.path, {
        additions: existing.additions + file.additions,
        deletions: existing.deletions + file.deletions,
      });
    }
  }
  return [...byPath.entries()].slice(0, 10).map(([filePath, delta]) => {
    const basename = filePath.split("/").pop() ?? filePath;
    if (delta.additions > 0 || delta.deletions > 0) {
      return `${basename} (+${delta.additions}/-${delta.deletions})`;
    }
    return basename;
  });
}

function extractPlanSummary(projection: SessionBriefProjection): string | null {
  for (let index = projection.plans.length - 1; index >= 0; index -= 1) {
    const plan = projection.plans[index];
    if (!plan) continue;
    if (plan.kind === "todo_list" && plan.steps.length > 0) {
      const done = plan.steps.filter((step) => step.status === "completed").length;
      const running = plan.steps.find((step) => step.status === "running");
      const nextPending = plan.steps.find((step) => step.status === "pending");
      const currentPart = running
        ? `正在做「${clipText(running.text, 48)}」`
        : nextPending
          ? `下一步「${clipText(nextPending.text, 48)}」`
          : "全部任务已完成";
      return `任务进度 ${done}/${plan.steps.length}，${currentPart}`;
    }
    if (plan.kind === "proposed_plan" && plan.markdown.trim().length > 0) {
      return `已生成实现方案：${clipText(plan.markdown.replace(/[#*`]/g, ""), 90)}`;
    }
  }
  return null;
}

function extractAssistantDecisionHint(text: string): string | null {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const questionLines = lines.filter((line) =>
    /[?？]$|是否需要|你希望|请确认|请选择|哪种方案|下一步|要不要|待确认/.test(line),
  );
  if (questionLines.length === 0) return null;
  return clipText(questionLines.slice(-2).join(" "), 220);
}

export function computeSessionBriefFingerprint(
  projection: SessionBriefProjection | null | undefined,
  annotation?: SessionAnnotationRecord | null,
  forkReason?: string | null,
): string {
  if (!projection) return "empty";
  const messages = visibleConversationMessages(projection);
  const lastMessage = messages[messages.length - 1];
  const latestRun = projection.runs[projection.runs.length - 1];
  const pendingCount = projection.runtimeRequests.filter((req) => req.status === "pending").length;
  const checkpointCount = projection.checkpoints.length;
  const annotationStamp = annotation
    ? `${annotation.statusMarker ?? ""}:${annotation.summary.length}:${annotation.entries.length}`
    : "";
  return [
    projection.thread.id,
    messages.length,
    lastMessage?.id ?? "",
    lastMessage?.text.length ?? 0,
    lastMessage?.streaming ? "1" : "0",
    projection.runs.length,
    latestRun?.status ?? "",
    pendingCount,
    checkpointCount,
    annotationStamp,
    (forkReason ?? "").trim(),
  ].join("|");
}

export function buildSessionBriefDigest(
  projection: SessionBriefProjection,
  annotation?: SessionAnnotationRecord | null,
  forkReason?: string | null,
): SessionBriefDigest {
  const messages = visibleConversationMessages(projection);
  const pendingItems = extractPendingItems(projection);
  const statusLabel = describeRunStatus(projection, pendingItems.length);
  const userMessages = messages.filter((message) => message.role === "user");
  const userQuestionHints: string[] = [];
  if (userMessages.length > 0) {
    userQuestionHints.push(clipText(userMessages[0]!.text, 240));
    if (userMessages.length > 1) {
      userQuestionHints.push(clipText(userMessages[userMessages.length - 1]!.text, 240));
    }
  }

  const workHighlights: string[] = [];
  const planSummary = extractPlanSummary(projection);
  if (planSummary) workHighlights.push(planSummary);
  const modifiedFiles = extractModifiedFiles(projection);
  if (modifiedFiles.length > 0) {
    workHighlights.push(`改动文件：${modifiedFiles.join("、")}`);
  }
  if (annotation && annotation.entries.length > 0) {
    const latestEntry = annotation.entries[0];
    if (latestEntry) {
      workHighlights.push(`最近标注：${clipText(latestEntry.content, 120)}`);
    }
  }

  const recentMessages = messages.slice(-8).map((message) => ({
    role: message.role,
    text: clipText(message.text, 520),
  }));

  const annotationStatus = resolveStatusPresetLabel(annotation?.statusMarker);
  const annotationSummary = annotation?.summary.trim() || undefined;
  const trimmedForkReason = forkReason?.trim() || undefined;

  return {
    threadTitle: projection.thread.title.trim() || "未命名会话",
    statusLabel,
    userQuestionHints,
    recentMessages,
    workHighlights,
    pendingItems,
    ...(annotationStatus ? { annotationStatus } : {}),
    ...(annotationSummary ? { annotationSummary } : {}),
    ...(trimmedForkReason ? { forkReason: trimmedForkReason } : {}),
    messageCount: messages.length,
  };
}

export function buildHeuristicSessionBrief(
  projection: SessionBriefProjection,
  annotation?: SessionAnnotationRecord | null,
  forkReason?: string | null,
): SessionBriefData {
  const digest = buildSessionBriefDigest(projection, annotation, forkReason);
  const messages = visibleConversationMessages(projection);
  const userMessages = messages.filter((message) => message.role === "user");
  const assistantMessages = messages.filter((message) => message.role === "assistant");
  const latestUser = userMessages[userMessages.length - 1];
  const firstUser = userMessages[0];
  const latestAssistant = assistantMessages[assistantMessages.length - 1];

  const statusParts: string[] = [digest.statusLabel];
  if (digest.annotationStatus) {
    statusParts.push(`人工标记「${digest.annotationStatus}」`);
  }
  const planSummary = extractPlanSummary(projection);
  if (planSummary) {
    statusParts.push(planSummary);
  }
  if (digest.forkReason) {
    statusParts.push(`分支背景：${digest.forkReason}`);
  }
  const previousStatus = statusParts.join("；");

  let userQuestion = "尚未提出具体问题。";
  if (firstUser && latestUser && firstUser.id !== latestUser.id) {
    userQuestion = `初始目标：${clipText(firstUser.text, 120)}；最近追问：${clipText(latestUser.text, 140)}`;
  } else if (latestUser) {
    userQuestion = clipText(latestUser.text, 220);
  } else if (digest.annotationSummary) {
    userQuestion = clipText(digest.annotationSummary, 220);
  }

  const outputParts: string[] = [];
  const modifiedFiles = extractModifiedFiles(projection);
  if (modifiedFiles.length > 0) {
    outputParts.push(`已变更 ${modifiedFiles.length} 个文件（${modifiedFiles.slice(0, 5).join("、")}）`);
  }
  if (latestAssistant) {
    const cleanAssistant = latestAssistant.text.replace(/```[\s\S]*?```/g, "[代码块]");
    outputParts.push(`最新回复摘要：${clipText(cleanAssistant, 180)}`);
  }
  if (digest.annotationSummary) {
    outputParts.push(`备注：${clipText(digest.annotationSummary, 100)}`);
  }
  const outputs =
    outputParts.length > 0 ? outputParts.join("；") : "暂无明显代码或结论产出。";

  let decisionsNeeded = "暂无阻塞决策，可直接验收结果或继续追问。";
  if (digest.pendingItems.length > 0) {
    decisionsNeeded = digest.pendingItems.slice(0, 3).join("；");
  } else if (latestAssistant) {
    const assistantHint = extractAssistantDecisionHint(latestAssistant.text);
    if (assistantHint) {
      decisionsNeeded = assistantHint;
    }
  } else if (annotation?.entries.some((entry) => entry.kind === "todo" || entry.kind === "warning")) {
    const actionEntry = annotation.entries.find(
      (entry) => entry.kind === "todo" || entry.kind === "warning",
    );
    if (actionEntry) {
      decisionsNeeded = `标注提醒：${clipText(actionEntry.content, 160)}`;
    }
  }

  const oneLiner = clipText(
    digest.threadTitle !== "未命名会话"
      ? `${digest.threadTitle} · ${digest.statusLabel}`
      : `${clipText(userQuestion, 32)} · ${digest.statusLabel}`,
    72,
  );

  return {
    oneLiner,
    previousStatus,
    userQuestion,
    outputs,
    decisionsNeeded,
  };
}

function resolvePrimaryFetchCredentials(targetUrl: string): RequestCredentials {
  if (typeof window === "undefined") return "omit";
  try {
    return new URL(targetUrl, window.location.origin).origin === window.location.origin
      ? "include"
      : "omit";
  } catch {
    return "omit";
  }
}

export async function fetchLocalBriefModels(
  ollamaUrl?: string,
): Promise<LocalBriefModelsResponse> {
  const baseUrl = resolvePrimaryEnvironmentHttpUrl("/api/local-brief/models");
  const url = new URL(baseUrl);
  if (ollamaUrl && ollamaUrl.trim().length > 0) {
    url.searchParams.set("ollamaUrl", ollamaUrl.trim());
  }
  const urlString = url.toString();
  const response = await fetch(urlString, {
    method: "GET",
    credentials: resolvePrimaryFetchCredentials(urlString),
  });
  if (!response.ok) {
    return {
      available: false,
      baseUrl: ollamaUrl?.trim() || DEFAULT_LOCAL_OLLAMA_URL,
      models: [],
      recommendedModel: null,
      error: `HTTP ${response.status}`,
    };
  }
  return (await response.json()) as LocalBriefModelsResponse;
}

export async function generateLocalOllamaBrief(
  digest: SessionBriefDigest,
  options: {
    readonly model?: string | undefined;
    readonly ollamaUrl?: string | undefined;
    readonly signal?: AbortSignal | undefined;
  },
): Promise<{
  readonly model: string;
  readonly generatedAt: string;
  readonly brief: SessionBriefData;
}> {
  const url = resolvePrimaryEnvironmentHttpUrl("/api/local-brief/generate");
  const response = await fetch(url, {
    method: "POST",
    credentials: resolvePrimaryFetchCredentials(url),
    headers: { "Content-Type": "application/json" },
    ...(options.signal ? { signal: options.signal } : {}),
    body: JSON.stringify({
      ollamaUrl: options.ollamaUrl?.trim() || DEFAULT_LOCAL_OLLAMA_URL,
      model: options.model && options.model !== "auto" ? options.model : undefined,
      threadTitle: digest.threadTitle,
      statusLabel: digest.statusLabel,
      userQuestionHints: digest.userQuestionHints,
      recentMessages: digest.recentMessages,
      workHighlights: digest.workHighlights,
      pendingItems: digest.pendingItems,
      annotationSummary: digest.annotationSummary,
      annotationStatus: digest.annotationStatus,
      forkReason: digest.forkReason,
    }),
  });
  const json = (await response.json()) as
    | {
        readonly ok: true;
        readonly model: string;
        readonly generatedAt: string;
        readonly brief: SessionBriefData;
      }
    | {
        readonly ok: false;
        readonly error?: string;
      };
  if (!response.ok || !json.ok) {
    throw new Error(("error" in json && json.error) || `生成 Brief 失败 (HTTP ${response.status})`);
  }
  return {
    model: json.model,
    generatedAt: json.generatedAt,
    brief: json.brief,
  };
}

export function formatSessionBriefMarkdown(
  brief: SessionBriefData,
  meta?: {
    readonly threadTitle?: string | undefined;
    readonly sourceLabel?: string | undefined;
  },
): string {
  const lines: string[] = [];
  lines.push(`# 会话速览（Brief）${meta?.threadTitle ? ` — ${meta.threadTitle}` : ""}`);
  if (meta?.sourceLabel) {
    lines.push(`> 来源：${meta.sourceLabel}`);
  }
  lines.push("");
  lines.push(`- **一句话概括**：${brief.oneLiner}`);
  lines.push(`- **之前状态**：${brief.previousStatus}`);
  lines.push(`- **我的问题**：${brief.userQuestion}`);
  lines.push(`- **已有产出**：${brief.outputs}`);
  lines.push(`- **待我决策**：${brief.decisionsNeeded}`);
  return lines.join("\n");
}
