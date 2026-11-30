import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { requestUrl } from "./requestUrl.ts";

export const LOCAL_BRIEF_MODELS_PATH = "/api/local-brief/models";
export const LOCAL_BRIEF_GENERATE_PATH = "/api/local-brief/generate";
export const DEFAULT_LOCAL_OLLAMA_BASE_URL = "http://127.0.0.1:11434";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const EMBEDDING_MODEL_PATTERN = /(?:embed|bge-|mxbai|rerank|minilm)/i;
const FAST_SMALL_MODEL_PATTERNS = [
  /^qwen3(?:\.\d+)?:4b/i,
  /^qwen2\.5:3b/i,
  /^qwen3(?:\.\d+)?:1\.7b/i,
  /^llama3\.2:3b/i,
  /^gemma3:4b/i,
  /^phi4-mini/i,
  /^qwen3(?:\.\d+)?:8b/i,
  /^qwen3(?:\.\d+)?:9b/i,
  /^qwen2\.5:7b/i,
  /^qwen3(?:\.\d+)?:0\.6b/i,
];

export interface LocalBriefModelInfo {
  readonly name: string;
  readonly sizeBytes: number | null;
  readonly parameterSize: string | null;
  readonly family: string | null;
  readonly isEmbedding: boolean;
}

export interface LocalBriefPayload {
  readonly oneLiner: string;
  readonly previousStatus: string;
  readonly userQuestion: string;
  readonly outputs: string;
  readonly decisionsNeeded: string;
}

export interface LocalBriefGenerateRequest {
  readonly ollamaUrl?: string | undefined;
  readonly model?: string | undefined;
  readonly threadTitle?: string | undefined;
  readonly statusLabel?: string | undefined;
  readonly userQuestionHints?: ReadonlyArray<string> | undefined;
  readonly recentMessages?:
    | ReadonlyArray<{
        readonly role: "user" | "assistant";
        readonly text: string;
      }>
    | undefined;
  readonly workHighlights?: ReadonlyArray<string> | undefined;
  readonly pendingItems?: ReadonlyArray<string> | undefined;
  readonly annotationSummary?: string | undefined;
  readonly annotationStatus?: string | undefined;
  readonly forkReason?: string | undefined;
}

export function normalizeLocalOllamaBaseUrl(raw?: string | null): string | null {
  const trimmed = (raw ?? "").trim();
  const candidate = trimmed.length > 0 ? trimmed : DEFAULT_LOCAL_OLLAMA_BASE_URL;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }
  if (!LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
    return null;
  }
  const normalizedPath = parsed.pathname.replace(/\/+$/, "");
  return `${parsed.protocol}//${parsed.host}${normalizedPath}`;
}

export function selectRecommendedOllamaModel(
  models: ReadonlyArray<LocalBriefModelInfo>,
): string | null {
  const chatModels = models.filter((model) => !model.isEmbedding);
  if (chatModels.length === 0) return null;

  for (const pattern of FAST_SMALL_MODEL_PATTERNS) {
    const match = chatModels.find((model) => pattern.test(model.name));
    if (match) return match.name;
  }

  const sorted = [...chatModels].sort((left, right) => {
    const leftSize = left.sizeBytes ?? Number.MAX_SAFE_INTEGER;
    const rightSize = right.sizeBytes ?? Number.MAX_SAFE_INTEGER;
    return leftSize - rightSize;
  });
  return sorted[0]?.name ?? null;
}

function parseOllamaTags(raw: unknown): ReadonlyArray<LocalBriefModelInfo> {
  if (typeof raw !== "object" || raw === null || !Array.isArray((raw as { models?: unknown }).models)) {
    return [];
  }
  const items = (raw as { models: ReadonlyArray<unknown> }).models;
  const models: LocalBriefModelInfo[] = [];
  for (const entry of items) {
    if (typeof entry !== "object" || entry === null) continue;
    const record = entry as Record<string, unknown>;
    const name = typeof record.name === "string"
      ? record.name.trim()
      : typeof record.model === "string"
        ? record.model.trim()
        : "";
    if (!name) continue;
    const details =
      typeof record.details === "object" && record.details !== null
        ? (record.details as Record<string, unknown>)
        : null;
    const sizeBytes =
      typeof record.size === "number" && Number.isFinite(record.size) ? record.size : null;
    const parameterSize =
      typeof details?.parameter_size === "string" && details.parameter_size.trim().length > 0
        ? details.parameter_size.trim()
        : null;
    const family =
      typeof details?.family === "string" && details.family.trim().length > 0
        ? details.family.trim()
        : null;
    models.push({
      name,
      sizeBytes,
      parameterSize,
      family,
      isEmbedding: EMBEDDING_MODEL_PATTERN.test(name),
    });
  }
  return models;
}

function clipText(value: string, maxChars: number): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxChars) return normalized;
  return `${normalized.slice(0, maxChars - 1)}…`;
}

function formatFieldValue(value: unknown, fallback: string): string {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : fallback;
  }
  if (Array.isArray(value)) {
    const parts = value
      .map((item) => (typeof item === "string" ? item.trim() : ""))
      .filter((item) => item.length > 0);
    return parts.length > 0 ? parts.join("；") : fallback;
  }
  return fallback;
}

export function parseBriefJsonContent(rawContent: string): LocalBriefPayload | null {
  const withoutThink = rawContent.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const unfenced = withoutThink
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  const start = unfenced.indexOf("{");
  const end = unfenced.lastIndexOf("}");
  if (start < 0 || end <= start) {
    return null;
  }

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
  const previousStatus = formatFieldValue(
    obj.previousStatus ?? obj.status ?? obj.state,
    "暂无明确状态记录",
  );
  const userQuestion = formatFieldValue(
    obj.userQuestion ?? obj.question ?? obj.goal,
    "暂无明确问题记录",
  );
  const outputs = formatFieldValue(
    obj.outputs ?? obj.output ?? obj.artifacts,
    "尚未产生明显代码或文档产出",
  );
  const decisionsNeeded = formatFieldValue(
    obj.decisionsNeeded ?? obj.decision ?? obj.nextSteps ?? obj.nextAction,
    "暂无阻塞决策，可继续推进或验收",
  );
  const oneLiner = formatFieldValue(
    obj.oneLiner ?? obj.summary ?? obj.title,
    clipText(`${userQuestion} — ${previousStatus}`, 64),
  );

  return {
    oneLiner: clipText(oneLiner, 120),
    previousStatus: clipText(previousStatus, 320),
    userQuestion: clipText(userQuestion, 320),
    outputs: clipText(outputs, 420),
    decisionsNeeded: clipText(decisionsNeeded, 320),
  };
}

export function buildLocalBriefPrompt(payload: LocalBriefGenerateRequest): {
  readonly system: string;
  readonly user: string;
} {
  const system = [
    "你是编程会话上下文恢复助手。用户刚切换回一个历史或暂停的 AI 编程会话，需要 5 秒内快速找回上下文。",
    "请严格只输出一个合法 JSON 对象，不要输出任何额外说明或 Markdown 代码块，字段必须包含：",
    '- "oneLiner": 一句话概括该会话主题与进展（不超过32个字）',
    '- "previousStatus": 之前做到哪一步、当前处于什么状态（1-2句，简洁具体）',
    '- "userQuestion": 用户的核心问题或目标是什么（1-2句，忠实还原用户诉求）',
    '- "outputs": 目前大概产出了什么（修改的文件、方案、结论或命令结果，1-3个要点，用中文分号分隔）',
    '- "decisionsNeeded": 现在需要用户做什么决策、确认或下一步操作（若无待决策项，请直接写“暂无待决策项，可直接验收或继续追问”）',
    "所有内容使用简体中文，保持客观精炼，不要编造未出现的事实。",
  ].join("\n");

  const lines: string[] = [];
  if (payload.threadTitle?.trim()) {
    lines.push(`会话标题：${clipText(payload.threadTitle, 140)}`);
  }
  if (payload.statusLabel?.trim()) {
    lines.push(`系统运行状态：${clipText(payload.statusLabel, 80)}`);
  }
  if (payload.annotationStatus?.trim() || payload.annotationSummary?.trim()) {
    lines.push(
      `人工标注：${[payload.annotationStatus?.trim(), payload.annotationSummary?.trim()].filter(Boolean).join(" | ")}`,
    );
  }
  if (payload.forkReason?.trim()) {
    lines.push(`派生/分支原因：${clipText(payload.forkReason, 200)}`);
  }
  if (payload.pendingItems && payload.pendingItems.length > 0) {
    lines.push("当前挂起/待确认项：");
    for (const item of payload.pendingItems.slice(0, 6)) {
      lines.push(`- ${clipText(item, 220)}`);
    }
  }
  if (payload.userQuestionHints && payload.userQuestionHints.length > 0) {
    lines.push("用户关键提问：");
    for (const hint of payload.userQuestionHints.slice(0, 5)) {
      lines.push(`- ${clipText(hint, 280)}`);
    }
  }
  if (payload.workHighlights && payload.workHighlights.length > 0) {
    lines.push("关键工具/文件产出记录：");
    for (const item of payload.workHighlights.slice(0, 12)) {
      lines.push(`- ${clipText(item, 180)}`);
    }
  }
  if (payload.recentMessages && payload.recentMessages.length > 0) {
    lines.push("最近对话摘录（按时间顺序）：");
    for (const msg of payload.recentMessages.slice(-8)) {
      const label = msg.role === "user" ? "用户" : "助手";
      lines.push(`[${label}] ${clipText(msg.text, 550)}`);
    }
  }

  return {
    system,
    user: lines.length > 0 ? lines.join("\n") : "当前会话暂无对话内容。",
  };
}

async function fetchLocalOllamaModels(baseUrl: string): Promise<{
  readonly available: boolean;
  readonly baseUrl: string;
  readonly models: ReadonlyArray<LocalBriefModelInfo>;
  readonly recommendedModel: string | null;
  readonly error?: string | undefined;
}> {
  try {
    const response = await fetch(`${baseUrl}/api/tags`, {
      method: "GET",
      signal: AbortSignal.timeout(2500),
    });
    if (!response.ok) {
      return {
        available: false,
        baseUrl,
        models: [],
        recommendedModel: null,
        error: `Ollama returned HTTP ${response.status}`,
      };
    }
    const json = await response.json();
    const models = parseOllamaTags(json);
    return {
      available: true,
      baseUrl,
      models,
      recommendedModel: selectRecommendedOllamaModel(models),
    };
  } catch (error) {
    return {
      available: false,
      baseUrl,
      models: [],
      recommendedModel: null,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

async function generateOllamaBrief(
  baseUrl: string,
  request: LocalBriefGenerateRequest,
): Promise<
  | {
      readonly ok: true;
      readonly model: string;
      readonly generatedAt: string;
      readonly brief: LocalBriefPayload;
    }
  | {
      readonly ok: false;
      readonly error: string;
      readonly status: number;
    }
> {
  let model = request.model?.trim() ?? "";
  if (!model) {
    const discovered = await fetchLocalOllamaModels(baseUrl);
    if (!discovered.available) {
      return {
        ok: false,
        status: 503,
        error: `本地 Ollama 未连接 (${baseUrl}): ${discovered.error ?? "unreachable"}`,
      };
    }
    if (!discovered.recommendedModel) {
      return {
        ok: false,
        status: 400,
        error: "本地 Ollama 未找到可用的对话模型，请先拉取一个小模型（如 qwen3:4b）。",
      };
    }
    model = discovered.recommendedModel;
  }

  const prompt = buildLocalBriefPrompt(request);
  try {
    const response = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(45_000),
      body: JSON.stringify({
        model,
        stream: false,
        think: false,
        format: "json",
        options: {
          temperature: 0.2,
          num_predict: 512,
        },
        messages: [
          { role: "system", content: prompt.system },
          { role: "user", content: prompt.user },
        ],
      }),
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      return {
        ok: false,
        status: 502,
        error: `Ollama 请求失败 (HTTP ${response.status}): ${clipText(detail, 200)}`,
      };
    }

    const payload = (await response.json()) as {
      readonly message?: { readonly content?: unknown };
      readonly response?: unknown;
    };
    const rawContent =
      typeof payload.message?.content === "string"
        ? payload.message.content
        : typeof payload.response === "string"
          ? payload.response
          : "";
    const brief = parseBriefJsonContent(rawContent);
    if (!brief) {
      return {
        ok: false,
        status: 502,
        error: `模型 ${model} 未返回有效的 JSON 摘要。`,
      };
    }
    return {
      ok: true,
      model,
      generatedAt: new Date().toISOString(),
      brief,
    };
  } catch (error) {
    return {
      ok: false,
      status: 503,
      error: `调用本地 Ollama (${model}) 失败：${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

const layerModelsRoute = HttpRouter.add(
  "GET",
  LOCAL_BRIEF_MODELS_PATH,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const rawBaseUrl = Option.getOrUndefined(requestUrl(request))?.searchParams.get("ollamaUrl");
    const baseUrl = normalizeLocalOllamaBaseUrl(rawBaseUrl);
    if (baseUrl === null) {
      return HttpServerResponse.jsonUnsafe(
        {
          available: false,
          baseUrl: rawBaseUrl ?? "",
          models: [],
          recommendedModel: null,
          error: "仅允许连接本机回环地址（127.0.0.1 / localhost）的 Ollama 服务。",
        },
        { status: 400 },
      );
    }
    const result = yield* Effect.promise(() => fetchLocalOllamaModels(baseUrl));
    return HttpServerResponse.jsonUnsafe(result, { status: 200 });
  }),
);

const layerGenerateRoute = HttpRouter.add(
  "POST",
  LOCAL_BRIEF_GENERATE_PATH,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const parsedBody = yield* request.json.pipe(Effect.option);
    if (
      Option.isNone(parsedBody) ||
      typeof parsedBody.value !== "object" ||
      parsedBody.value === null
    ) {
      return HttpServerResponse.jsonUnsafe(
        { ok: false, error: "请求体必须是 JSON 对象。" },
        { status: 400 },
      );
    }
    const body = parsedBody.value as LocalBriefGenerateRequest;
    const baseUrl = normalizeLocalOllamaBaseUrl(body.ollamaUrl);
    if (baseUrl === null) {
      return HttpServerResponse.jsonUnsafe(
        {
          ok: false,
          error: "仅允许连接本机回环地址（127.0.0.1 / localhost）的 Ollama 服务。",
        },
        { status: 400 },
      );
    }
    const result = yield* Effect.promise(() => generateOllamaBrief(baseUrl, body));
    if (!result.ok) {
      return HttpServerResponse.jsonUnsafe(
        { ok: false, error: result.error },
        { status: result.status },
      );
    }
    return HttpServerResponse.jsonUnsafe(result, { status: 200 });
  }),
);

export const layerLocalBriefRoutes = Layer.mergeAll(layerModelsRoute, layerGenerateRoute);
