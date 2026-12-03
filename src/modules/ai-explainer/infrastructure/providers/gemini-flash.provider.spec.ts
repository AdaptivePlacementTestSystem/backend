import { afterEach, describe, expect, it, vi } from 'vitest';
import { GeminiFlashProvider } from './gemini-flash.provider';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const sampleParams = {
  content: 'She ___ to school every day.',
  options: { A: 'go', B: 'goes', C: 'went', D: 'gone' },
  correctAnswer: 'B',
  skill: 'GRAMMAR',
};

function makeConfig(values: Record<string, string | undefined>) {
  return { get: (key: string) => values[key] };
}

describe('GeminiFlashProvider (LLM Gateway)', () => {
  it('trả về giải thích dự phòng khi chưa cấu hình API key', async () => {
    vi.stubEnv('LITELLM_BASE_URL', '');
    vi.stubEnv('LITELLM_API_KEY', '');
    vi.stubEnv('LITELLM_MODEL', '');
    vi.stubEnv('GEMINI_API_KEY', '');
    const provider = new GeminiFlashProvider(makeConfig({}) as never);
    const out = JSON.parse(await provider.generateExplanation(sampleParams));
    expect(out.v).toBe(1);
    expect(out.general).toContain('B');
    expect(out.options.B).toBeTruthy();
  });

  it('gọi LLM Gateway thật và parse JSON (kể cả khi bọc markdown fence)', async () => {
    const fetcher = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          model: 'gemini-2.5-flash',
          choices: [
            {
              finish_reason: 'stop',
              message: {
                content:
                  '```json\n{"v":1,"general":"Thì hiện tại đơn với chủ ngữ số ít.","options":{"A":"Sai ngôi","B":"Đúng","C":"Quá khứ","D":"Phân từ"}}\n```',
              },
            },
          ],
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal('fetch', fetcher);

    const provider = new GeminiFlashProvider(
      makeConfig({
        'gemini.apiKey': 'gem-key',
        'gemini.model': 'gemini-2.5-flash',
      }) as never,
    );
    const out = JSON.parse(await provider.generateExplanation(sampleParams));
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][0]).toBe(
      'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    );
    expect(out.general).toBe('Thì hiện tại đơn với chủ ngữ số ít.');
    expect(out.options.B).toBe('Đúng');
  });

  it('fallback an toàn khi LLM trả lỗi hoặc JSON sai cấu trúc', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('Server error', { status: 500 })),
    );
    const provider = new GeminiFlashProvider(
      makeConfig({
        'gemini.apiKey': 'gem-key',
        'gemini.model': 'gemini-2.5-flash',
      }) as never,
    );
    const out = JSON.parse(await provider.generateExplanation(sampleParams));
    expect(out.v).toBe(1);
    expect(out.general).toContain('Đáp án đúng là B');
  });
});
