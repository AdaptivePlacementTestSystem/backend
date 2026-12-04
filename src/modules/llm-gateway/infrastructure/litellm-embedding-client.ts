import { EmbeddingClient } from '../domain/embedding-client';
import {
  extractProviderErrorSnippet,
  logAiProviderError,
} from './ai-error-logger';
import {
  GEMINI_OPENAI_BASE_URL,
  openAiCompatibleUrl,
  resolveGatewayKey,
} from './openai-compatible-url';

/** Gọi endpoint /v1/embeddings của LiteLLM (định dạng OpenAI). Không ghi nội dung vào log. */
export class LiteLlmEmbeddingClient implements EmbeddingClient {
  constructor(
    private readonly opts: {
      baseUrl: string;
      apiKey: string;
      model: string;
      timeoutMs?: number;
    },
  ) {}

  get model(): string {
    return this.opts.model;
  }

  async embed(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    const res = await fetch(
      openAiCompatibleUrl(this.opts.baseUrl, 'embeddings'),
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${this.opts.apiKey}`,
        },
        body: JSON.stringify({ model: this.opts.model, input: texts }),
        signal: AbortSignal.timeout(this.opts.timeoutMs ?? 60000),
        redirect: 'error',
      },
    );
    if (!res.ok) {
      const raw = await res.text().catch(() => '');
      logAiProviderError({
        endpoint: 'embeddings',
        baseUrl: this.opts.baseUrl,
        model: this.opts.model,
        errorCode: `EMBEDDING_HTTP_${res.status}`,
        httpStatus: res.status,
        providerDetail: extractProviderErrorSnippet(raw),
      });
      throw new Error(`EMBEDDING_HTTP_${res.status}`);
    }
    const body = (await res.json()) as {
      data?: Array<{ index?: number; embedding: number[] }>;
    };
    const data = body.data;
    // Gemini OpenAI-compatible (proto3 JSON) bỏ qua trường index khi index = 0.
    const normalized = Array.isArray(data)
      ? data.map((entry, position) =>
          entry && typeof entry === 'object'
            ? {
                ...entry,
                index: entry.index === undefined ? position : entry.index,
              }
            : entry,
        )
      : null;
    if (
      !normalized ||
      normalized.length !== texts.length ||
      normalized.some(
        (entry) =>
          !entry ||
          !Number.isInteger(entry.index) ||
          entry.index < 0 ||
          entry.index >= texts.length ||
          !Array.isArray(entry.embedding) ||
          entry.embedding.length === 0 ||
          entry.embedding.some(
            (value) => typeof value !== 'number' || !Number.isFinite(value),
          ),
      ) ||
      new Set(normalized.map((entry) => entry.index)).size !== texts.length ||
      new Set(normalized.map((entry) => entry.embedding.length)).size !== 1
    ) {
      logAiProviderError({
        endpoint: 'embeddings',
        baseUrl: this.opts.baseUrl,
        model: this.opts.model,
        errorCode: 'EMBEDDING_INVALID_RESPONSE',
        providerDetail: `expected=${texts.length}, actual=${Array.isArray(data) ? data.length : 'non-array'}`,
      });
      throw new Error('EMBEDDING_INVALID_RESPONSE');
    }
    return [...normalized]
      .sort((a, b) => a.index - b.index)
      .map((d) => d.embedding);
  }
}

/**
 * Trả về null khi chưa đặt mô hình embedding (T3 tắt mặc định).
 * Hỗ trợ cả LITELLM_EMBED_MODEL và LITELLM_EMBEDDING_MODEL (đồng bộ docker-compose),
 * đồng thời fallback sang Gemini OpenAI-compatible URL khi chỉ cấu hình GEMINI_API_KEY.
 */
export function createEmbeddingClientFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): EmbeddingClient | null {
  const model =
    env.LITELLM_EMBED_MODEL?.trim() || env.LITELLM_EMBEDDING_MODEL?.trim();
  const baseUrl =
    env.LITELLM_BASE_URL?.trim() ||
    (env.GEMINI_API_KEY?.trim() ? GEMINI_OPENAI_BASE_URL : undefined);
  const apiKey = resolveGatewayKey(baseUrl, env);
  if (!model || !baseUrl || !apiKey) return null;
  return new LiteLlmEmbeddingClient({ baseUrl, apiKey, model });
}
