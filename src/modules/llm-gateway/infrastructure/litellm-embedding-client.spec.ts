import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  LiteLlmEmbeddingClient,
  createEmbeddingClientFromEnv,
} from './litellm-embedding-client';
import { extractProviderErrorSnippet } from './ai-error-logger';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('createEmbeddingClientFromEnv', () => {
  it('trả về null khi chưa cấu hình mô hình embedding', () => {
    expect(
      createEmbeddingClientFromEnv({
        LITELLM_BASE_URL: 'http://localhost:4000',
        LITELLM_API_KEY: 'key',
      }),
    ).toBeNull();
  });

  it('đọc được cả LITELLM_EMBED_MODEL và LITELLM_EMBEDDING_MODEL', () => {
    const c1 = createEmbeddingClientFromEnv({
      LITELLM_BASE_URL: 'http://localhost:4000',
      LITELLM_API_KEY: 'key',
      LITELLM_EMBED_MODEL: 'text-embedding-3-small',
    });
    expect(c1?.model).toBe('text-embedding-3-small');

    const c2 = createEmbeddingClientFromEnv({
      LITELLM_BASE_URL: 'http://localhost:4000',
      LITELLM_API_KEY: 'key',
      LITELLM_EMBEDDING_MODEL: 'gemini-embedding-001',
    });
    expect(c2?.model).toBe('gemini-embedding-001');
  });

  it('tự fallback sang Gemini OpenAI-compatible URL khi chỉ cấu hình GEMINI_API_KEY + LITELLM_EMBEDDING_MODEL', () => {
    const client = createEmbeddingClientFromEnv({
      GEMINI_API_KEY: 'gem-key',
      LITELLM_EMBEDDING_MODEL: 'gemini-embedding-001',
    });
    expect(client?.model).toBe('gemini-embedding-001');
  });

  it('chấp nhận phản hồi Gemini embedding bỏ qua trường index=0 (proto3 JSON)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            object: 'list',
            data: [
              { object: 'embedding', embedding: [0.1, 0.2] },
              { object: 'embedding', index: 1, embedding: [0.3, 0.4] },
            ],
          }),
          { status: 200 },
        ),
      ),
    );
    const client = new LiteLlmEmbeddingClient({
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
      apiKey: 'gem-key',
      model: 'gemini-embedding-001',
    });
    await expect(client.embed(['first', 'second'])).resolves.toEqual([
      [0.1, 0.2],
      [0.3, 0.4],
    ]);
  });

  it('trích gọn thông báo lỗi từ JSON của Google/Groq', () => {
    expect(
      extractProviderErrorSnippet(
        '[{"error":{"code":404,"status":"NOT_FOUND","message":"model not found"}}]',
      ),
    ).toBe('NOT_FOUND | 404 | model not found');
  });
});
