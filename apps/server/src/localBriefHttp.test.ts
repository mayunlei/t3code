import { describe, expect, it } from "vitest";

import {
  buildLocalBriefPrompt,
  DEFAULT_LOCAL_OLLAMA_BASE_URL,
  normalizeLocalOllamaBaseUrl,
  parseBriefJsonContent,
  selectRecommendedOllamaModel,
} from "./localBriefHttp.ts";

describe("localBriefHttp", () => {
  it("allows only loopback Ollama endpoints", () => {
    expect(normalizeLocalOllamaBaseUrl(undefined)).toBe(DEFAULT_LOCAL_OLLAMA_BASE_URL);
    expect(normalizeLocalOllamaBaseUrl("http://localhost:11434/")).toBe("http://localhost:11434");
    expect(normalizeLocalOllamaBaseUrl("http://127.0.0.1:11434")).toBe("http://127.0.0.1:11434");
    expect(normalizeLocalOllamaBaseUrl("http://[::1]:11434")).toBe("http://[::1]:11434");
    expect(normalizeLocalOllamaBaseUrl("https://api.openai.com")).toBeNull();
    expect(normalizeLocalOllamaBaseUrl("http://192.168.1.5:11434")).toBeNull();
    expect(normalizeLocalOllamaBaseUrl("file:///etc/passwd")).toBeNull();
  });

  it("prefers fast small chat models and ignores embedding models", () => {
    const recommended = selectRecommendedOllamaModel([
      {
        name: "nomic-embed-text:latest",
        sizeBytes: 274_000_000,
        parameterSize: null,
        family: "nomic-bert",
        isEmbedding: true,
      },
      {
        name: "qwen3.5:9b",
        sizeBytes: 7_600_000_000,
        parameterSize: "9B",
        family: "qwen3",
        isEmbedding: false,
      },
      {
        name: "qwen3:4b",
        sizeBytes: 2_500_000_000,
        parameterSize: "4B",
        family: "qwen3",
        isEmbedding: false,
      },
    ]);
    expect(recommended).toBe("qwen3:4b");
  });

  it("parses JSON brief even when wrapped in think tags or code fences", () => {
    const parsed = parseBriefJsonContent(`
<think>internal reasoning</think>
\`\`\`json
{
  "oneLiner": "完成深色字体亮度调整与右侧标注面板",
  "previousStatus": "已完成前 3 项定制并重新打包",
  "userQuestion": "希望字体更亮，并增加上下文 Brief",
  "outputs": ["更新 index.css", "新增标注面板"],
  "decisionsNeeded": "确认是否默认自动调用 qwen3:4b 生成速览"
}
\`\`\`
`);
    expect(parsed).not.toBeNull();
    expect(parsed?.oneLiner).toContain("深色字体");
    expect(parsed?.outputs).toBe("更新 index.css；新增标注面板");
    expect(parsed?.decisionsNeeded).toContain("qwen3:4b");
  });

  it("builds a concise prompt containing title, annotations, and recent turns", () => {
    const prompt = buildLocalBriefPrompt({
      threadTitle: "优化登录流程",
      statusLabel: "等待用户输入",
      annotationStatus: "待验证",
      annotationSummary: "先测 OAuth 回调",
      forkReason: "从主线程分叉验证免密登录方案",
      recentMessages: [
        { role: "user", text: "请把回调改成 PKCE" },
        { role: "assistant", text: "已修改 auth.ts，是否同步改移动端？" },
      ],
    });
    expect(prompt.user).toContain("优化登录流程");
    expect(prompt.user).toContain("先测 OAuth 回调");
    expect(prompt.user).toContain("从主线程分叉验证免密登录方案");
    expect(prompt.user).toContain("PKCE");
  });
});
