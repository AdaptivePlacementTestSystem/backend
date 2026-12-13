import { describe, expect, it } from 'vitest';
import {
  GROQ_OPENAI_BASE_URL,
  openAiCompatibleUrl,
  resolveCheckGatewayConfig,
  resolveGatewayKey,
} from './openai-compatible-url';

describe('OpenAI compatible endpoint URLs', () => {
  it('retains the existing LiteLLM route', () => {
    expect(openAiCompatibleUrl('http://localhost:4000/', 'embeddings')).toBe(
      'http://localhost:4000/v1/embeddings',
    );
  });
  it('uses Gemini compatibility paths without appending another version', () => {
    const base = 'https://generativelanguage.googleapis.com/v1beta/openai/';
    expect(openAiCompatibleUrl(base, 'chat/completions')).toBe(
      'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    );
    expect(openAiCompatibleUrl(base, 'embeddings')).toBe(
      'https://generativelanguage.googleapis.com/v1beta/openai/embeddings',
    );
  });
  it('rejects credentials and query strings in the base URL', () => {
    expect(() =>
      openAiCompatibleUrl('https://u:p@example.com', 'embeddings'),
    ).toThrow();
    expect(() =>
      openAiCompatibleUrl('https://example.com/?key=value', 'embeddings'),
    ).toThrow();
  });
  it('never forwards a Gemini key to an unrelated endpoint', () => {
    const env = { GEMINI_API_KEY: 'test-key' };
    expect(
      resolveGatewayKey(
        'https://generativelanguage.googleapis.com/v1beta/openai',
        env,
      ),
    ).toBe('test-key');
    expect(
      resolveGatewayKey('https://example.com/v1beta/openai', env),
    ).toBeUndefined();
    expect(
      resolveGatewayKey(
        'https://generativelanguage.googleapis.com/v1beta/openai?x=1',
        env,
      ),
    ).toBeUndefined();
  });

  it('ưu tiên Groq cho G5; không fallback Gemini (fail-closed), chỉ LiteLLM tường minh', () => {
    expect(
      resolveCheckGatewayConfig({
        GROQ_API_KEY: 'gsk_test',
        GEMINI_API_KEY: 'gem_test',
      }),
    ).toEqual({
      baseUrl: GROQ_OPENAI_BASE_URL,
      model: 'openai/gpt-oss-20b',
      apiKey: 'gsk_test',
    });
    expect(openAiCompatibleUrl(GROQ_OPENAI_BASE_URL, 'chat/completions')).toBe(
      'https://api.groq.com/openai/v1/chat/completions',
    );
    expect(resolveCheckGatewayConfig({ GEMINI_API_KEY: 'gem_test' })).toEqual(
      {},
    );
    expect(resolveCheckGatewayConfig({})).toEqual({});
    expect(
      resolveCheckGatewayConfig({
        GEMINI_API_KEY: 'gem_test',
        LITELLM_BASE_URL: 'http://litellm:4000',
        LITELLM_MODEL: 'm',
        LITELLM_API_KEY: 'k',
      }),
    ).toEqual({ baseUrl: 'http://litellm:4000', model: 'm', apiKey: 'k' });
  });
});
