import { z } from "zod";

/* ------------------------------------------------------------------ *
 * Wire schemas (OpenAI-compatible shapes)
 * ------------------------------------------------------------------ */

export const ChatMessageSchema = z.object({
  role: z.enum(["system", "user", "assistant", "tool"]),
  content: z.string(),
  name: z.string().optional(),
  toolCallId: z.string().optional(),
});
export type ChatMessage = z.infer<typeof ChatMessageSchema>;

export const ToolCallSchema = z.object({
  id: z.string(),
  type: z.literal("function"),
  function: z.object({
    name: z.string(),
    arguments: z.record(z.unknown()),
  }),
});
export type ToolCall = z.infer<typeof ToolCallSchema>;

export const ChatCompletionSchema = z.object({
  content: z.string(),
  model: z.string(),
  finishReason: z.string().optional(),
  usage: z
    .object({
      promptTokens: z.number().nonnegative(),
      completionTokens: z.number().nonnegative(),
      totalTokens: z.number().nonnegative(),
    })
    .optional(),
});
export type ChatCompletion = z.infer<typeof ChatCompletionSchema>;

export type ProviderKind =
  | "openai-compatible"
  | "anthropic"
  | "google"
  | "ollama"
  | "custom";

export interface AiProvider {
  readonly id: string;
  readonly kind: ProviderKind;
  readonly displayName: string;
  listModels(signal?: AbortSignal): Promise<Array<{ id: string; name: string }>>;
  chat(
    messages: ChatMessage[],
    opts?: { model?: string; temperature?: number; signal?: AbortSignal },
  ): Promise<ChatCompletion>;
  chatStream(
    messages: ChatMessage[],
    opts?: { model?: string; temperature?: number; signal?: AbortSignal },
  ): AsyncIterable<string>;
}

export type ProviderConfig = {
  id: string;
  name: string;
  kind: ProviderKind;
  baseUrl?: string | null;
  apiKey?: string | null;
  defaultModel?: string | null;
};

function splitSystem(messages: ChatMessage[]): {
  system: string;
  rest: ChatMessage[];
} {
  const sys = messages
    .filter((m) => m.role === "system")
    .map((m) => m.content)
    .join("\n\n");
  return { system: sys, rest: messages.filter((m) => m.role !== "system") };
}

/* ------------------------------------------------------------------ *
 * OpenAI-compatible (OpenAI, Groq, Together, LM Studio, vLLM, ...)
 * ------------------------------------------------------------------ */

export function openAiCompatible(cfg: ProviderConfig): AiProvider {
  const base = (cfg.baseUrl ?? "https://api.openai.com/v1").replace(/\/$/, "");
  const headers = (): Record<string, string> => {
    const h: Record<string, string> = { "Content-Type": "application/json" };
    if (cfg.apiKey) h.Authorization = `Bearer ${cfg.apiKey}`;
    return h;
  };

  return {
    id: cfg.id,
    kind: cfg.kind,
    displayName: cfg.name,
    async listModels(signal) {
      const res = await fetch(`${base}/models`, { headers: headers(), signal });
      if (!res.ok) throw new Error(`${cfg.name}: HTTP ${res.status}`);
      const json = (await res.json()) as { data?: Array<{ id: string }> };
      return (json.data ?? []).map((m) => ({ id: m.id, name: m.id }));
    },
    async chat(messages, opts) {
      const res = await fetch(`${base}/chat/completions`, {
        method: "POST",
        headers: headers(),
        signal: opts?.signal,
        body: JSON.stringify({
          model: opts?.model ?? cfg.defaultModel ?? "gpt-4o-mini",
          messages,
          temperature: opts?.temperature ?? 0.7,
          stream: false,
        }),
      });
      if (!res.ok) throw new Error(`${cfg.name}: HTTP ${res.status} ${await res.text()}`);
      const json = (await res.json()) as {
        model?: string;
        choices?: Array<{ message?: { content?: string }; finish_reason?: string }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
      };
      return {
        content: json.choices?.[0]?.message?.content ?? "",
        model: json.model ?? "",
        finishReason: json.choices?.[0]?.finish_reason,
        usage: json.usage
          ? {
              promptTokens: json.usage.prompt_tokens ?? 0,
              completionTokens: json.usage.completion_tokens ?? 0,
              totalTokens: json.usage.total_tokens ?? 0,
            }
          : undefined,
      };
    },
    async *chatStream(messages, opts) {
      const res = await fetch(`${base}/chat/completions`, {
        method: "POST",
        headers: headers(),
        signal: opts?.signal,
        body: JSON.stringify({
          model: opts?.model ?? cfg.defaultModel ?? "gpt-4o-mini",
          messages,
          temperature: opts?.temperature ?? 0.7,
          stream: true,
        }),
      });
      if (!res.ok || !res.body) throw new Error(`${cfg.name}: HTTP ${res.status}`);
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith("data:")) continue;
          const data = trimmed.slice(5).trim();
          if (data === "[DONE]") return;
          try {
            const chunk = JSON.parse(data) as {
              choices?: Array<{ delta?: { content?: string } }>;
            };
            const piece = chunk.choices?.[0]?.delta?.content;
            if (piece) yield piece;
          } catch {
            /* partial frame - wait for more bytes */
          }
        }
      }
    },
  };
}

/* ------------------------------------------------------------------ *
 * Ollama (fully local - no key, no network egress)
 * ------------------------------------------------------------------ */

export function ollama(cfg: ProviderConfig): AiProvider {
  const base = (cfg.baseUrl ?? "http://127.0.0.1:11434").replace(/\/$/, "");

  return {
    id: cfg.id,
    kind: "ollama",
    displayName: cfg.name,
    async listModels(signal) {
      const res = await fetch(`${base}/api/tags`, { signal });
      if (!res.ok) throw new Error(`Ollama: HTTP ${res.status}`);
      const json = (await res.json()) as {
        models?: Array<{ name: string; model?: string }>;
      };
      return (json.models ?? []).map((m) => ({
        id: m.name,
        name: m.name,
      }));
    },
    async chat(messages, opts) {
      const res = await fetch(`${base}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: opts?.signal,
        body: JSON.stringify({
          model: opts?.model ?? cfg.defaultModel ?? "llama3.1",
          messages,
          stream: false,
          options: { temperature: opts?.temperature ?? 0.7 },
        }),
      });
      if (!res.ok) throw new Error(`Ollama: HTTP ${res.status}`);
      const json = (await res.json()) as {
        message?: { content?: string };
        prompt_eval_count?: number;
        eval_count?: number;
      };
      const promptTokens = json.prompt_eval_count ?? 0;
      const completionTokens = json.eval_count ?? 0;
      return {
        content: json.message?.content ?? "",
        model: opts?.model ?? cfg.defaultModel ?? "",
        usage: {
          promptTokens,
          completionTokens,
          totalTokens: promptTokens + completionTokens,
        },
      };
    },
    async *chatStream(messages, opts) {
      const res = await fetch(`${base}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: opts?.signal,
        body: JSON.stringify({
          model: opts?.model ?? cfg.defaultModel ?? "llama3.1",
          messages,
          stream: true,
          options: { temperature: opts?.temperature ?? 0.7 },
        }),
      });
      if (!res.ok || !res.body) throw new Error(`Ollama: HTTP ${res.status}`);
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.trim()) continue;
          try {
            const chunk = JSON.parse(line) as {
              message?: { content?: string };
              done?: boolean;
            };
            if (chunk.done) return;
            const piece = chunk.message?.content;
            if (piece) yield piece;
          } catch {
            /* ignore */
          }
        }
      }
    },
  };
}

/* ------------------------------------------------------------------ *
 * Anthropic
 * ------------------------------------------------------------------ */

export function anthropic(cfg: ProviderConfig): AiProvider {
  const base = (cfg.baseUrl ?? "https://api.anthropic.com/v1").replace(/\/$/, "");
  const headers = () => ({
    "Content-Type": "application/json",
    "x-api-key": cfg.apiKey ?? "",
    "anthropic-version": "2023-06-01",
  });

  return {
    id: cfg.id,
    kind: "anthropic",
    displayName: cfg.name,
    async listModels() {
      const res = await fetch(`${base}/models`, { headers: headers() });
      if (!res.ok) throw new Error(`Anthropic: HTTP ${res.status}`);
      const json = (await res.json()) as { data?: Array<{ id: string }> };
      return (json.data ?? []).map((m) => ({ id: m.id, name: m.id }));
    },
    async chat(messages, opts) {
      const { system, rest } = splitSystem(messages);
      const res = await fetch(`${base}/messages`, {
        method: "POST",
        headers: headers(),
        signal: opts?.signal,
        body: JSON.stringify({
          model: opts?.model ?? cfg.defaultModel ?? "claude-3-5-sonnet-latest",
          max_tokens: 2048,
          temperature: opts?.temperature ?? 0.7,
          system: system || undefined,
          messages: rest.map((m) => ({ role: m.role, content: m.content })),
        }),
      });
      if (!res.ok) throw new Error(`Anthropic: HTTP ${res.status}`);
      const json = (await res.json()) as {
        model?: string;
        content?: Array<{ type: string; text?: string }>;
        usage?: { input_tokens?: number; output_tokens?: number };
      };
      const text = (json.content ?? [])
        .filter((c) => c.type === "text")
        .map((c) => c.text ?? "")
        .join("");
      const inputTokens = json.usage?.input_tokens ?? 0;
      const outputTokens = json.usage?.output_tokens ?? 0;
      return {
        content: text,
        model: json.model ?? "",
        usage: {
          promptTokens: inputTokens,
          completionTokens: outputTokens,
          totalTokens: inputTokens + outputTokens,
        },
      };
    },
    chatStream() {
      return unsupportedStream("Anthropic streaming is not implemented yet");
    },
  };
}

/* ------------------------------------------------------------------ *
 * Google Gemini
 * ------------------------------------------------------------------ */

/**
 * A stream that reports "not implemented" when it is first read.
 *
 * The providers that have not implemented streaming still have to satisfy the
 * interface, and an async generator that only throws is awkward to type: the
 * compiler insists on a `yield` it can never reach. This does the same job
 * without the dead code.
 */
function unsupportedStream(message: string): AsyncGenerator<never, void, undefined> {
  return {
    next(): Promise<IteratorResult<never, void>> {
      return Promise.reject(new Error(message));
    },
    return(): Promise<IteratorResult<never, void>> {
      return Promise.resolve({ done: true, value: undefined });
    },
    throw(error: unknown): Promise<IteratorResult<never, void>> {
      return Promise.reject(error);
    },
    [Symbol.asyncIterator](): AsyncGenerator<never, void, undefined> {
      return this;
    },
  };
}

export function googleAi(cfg: ProviderConfig): AiProvider {
  const base = (cfg.baseUrl ?? "https://generativelanguage.googleapis.com/v1beta").replace(/\/$/, "");

  return {
    id: cfg.id,
    kind: "google",
    displayName: cfg.name,
    async listModels(signal) {
      const res = await fetch(
        `${base}/models?key=${encodeURIComponent(cfg.apiKey ?? "")}`,
        { signal },
      );
      if (!res.ok) throw new Error(`Google: HTTP ${res.status}`);
      const json = (await res.json()) as {
        models?: Array<{ name: string; displayName?: string }>;
      };
      return (json.models ?? [])
        .filter((m) => m.name.includes("generateContent"))
        .map((m) => ({ id: m.name.replace("models/", ""), name: m.displayName ?? m.name }));
    },
    async chat(messages, opts) {
      const { system, rest } = splitSystem(messages);
      const model = opts?.model ?? cfg.defaultModel ?? "gemini-1.5-flash";
      const res = await fetch(
        `${base}/models/${model}:generateContent?key=${encodeURIComponent(cfg.apiKey ?? "")}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: opts?.signal,
          body: JSON.stringify({
            systemInstruction: system ? { parts: [{ text: system }] } : undefined,
            contents: rest.map((m) => ({
              role: m.role === "assistant" ? "model" : "user",
              parts: [{ text: m.content }],
            })),
            generationConfig: { temperature: opts?.temperature ?? 0.7 },
          }),
        },
      );
      if (!res.ok) throw new Error(`Google: HTTP ${res.status}`);
      const json = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
      };
      const text = (json.candidates?.[0]?.content?.parts ?? [])
        .map((p) => p.text ?? "")
        .join("");
      const promptTokens = json.usageMetadata?.promptTokenCount ?? 0;
      const completionTokens = json.usageMetadata?.candidatesTokenCount ?? 0;
      return {
        content: text,
        model,
        usage: {
          promptTokens,
          completionTokens,
          totalTokens: promptTokens + completionTokens,
        },
      };
    },
    chatStream() {
      return unsupportedStream("Google streaming is not implemented yet");
    },
  };
}

/* ------------------------------------------------------------------ *
 * Factory
 * ------------------------------------------------------------------ */

export function createProvider(cfg: ProviderConfig): AiProvider {
  switch (cfg.kind) {
    case "ollama":
      return ollama(cfg);
    case "anthropic":
      return anthropic(cfg);
    case "google":
      return googleAi(cfg);
    case "openai-compatible":
    case "custom":
    default:
      return openAiCompatible(cfg);
  }
}