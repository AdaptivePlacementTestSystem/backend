import { describe, expect, it } from 'vitest';
import { createEmbeddingClientFromEnv } from './litellm-embedding-client';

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
});
