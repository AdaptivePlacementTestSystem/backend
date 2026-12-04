import { afterEach, describe, expect, it, vi } from 'vitest';
import { contentFingerprint } from '../domain/content-fingerprint';
import { CheckIndependentAnswerUseCase } from './check-independent-answer.use-case';

function makePrisma(items: Array<Record<string, unknown>>) {
  return {
    item: {
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findMany: vi.fn().mockResolvedValue(items),
    },
    itemCheckResult: { create: vi.fn() },
    $transaction: vi.fn((fn) =>
      fn({ $executeRaw: vi.fn().mockResolvedValue(1) }),
    ),
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
describe('kiểm tra đáp án độc lập', () => {
  it('không gửi đáp án gốc cho mô hình và ghi cờ khi kết quả khác', async () => {
    vi.stubEnv('GROQ_API_KEY', '');
    vi.stubEnv('AI_CHECK_BASE_URL', '');
    vi.stubEnv('AI_CHECK_API_KEY', '');
    vi.stubEnv('AI_CHECK_MODEL', '');
    vi.stubEnv('AI_CHECK_DELAY_MS', '0');
    vi.stubEnv('LITELLM_BASE_URL', 'https://example.invalid');
    vi.stubEnv('LITELLM_API_KEY', 'key');
    vi.stubEnv('LITELLM_MODEL', 'model');
    const fetcher = vi.fn().mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            model: 'model',
            choices: [
              {
                finish_reason: 'stop',
                message: {
                  content: JSON.stringify({
                    answer: 'B',
                    explanationSupportsAnswer: true,
                  }),
                },
              },
            ],
          }),
          { status: 200 },
        ),
    );
    vi.stubGlobal('fetch', fetcher);
    const prisma = {
      item: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'i',
            content: 'Question',
            options: { A: 'one', B: 'two', C: 'three', D: 'four' },
            correctAnswer: 'A',
            explanation: { content: 'Why' },
            contentHash: 'hash',
          },
        ]),
      },
      itemCheckResult: { create: vi.fn() },
      $transaction: vi.fn((fn) =>
        fn({ $executeRaw: vi.fn().mockResolvedValue(1) }),
      ),
    };
    const result = await new CheckIndependentAnswerUseCase(
      prisma as never,
    ).execute('batch', 'C1');
    expect(result.flagged).toBe(1);
    const request = JSON.parse(fetcher.mock.calls[0][1].body);
    expect(request.messages[0].content).not.toContain('correctAnswer');
    expect(request.messages[0].content).not.toContain('Why');
    expect(fetcher).toHaveBeenCalledTimes(2);
    const secondRequest = JSON.parse(fetcher.mock.calls[1][1].body);
    expect(secondRequest.messages[0].content).toContain('Why');
    expect(secondRequest.messages[0].content).toContain('selectedAnswer');
    expect(prisma.itemCheckResult.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          level: 'SOFT',
          reasonCodes: [
            'INDEPENDENT_ANSWER_CHECKED',
            'INDEPENDENT_ANSWER_MISMATCH',
          ],
        }),
      }),
    );
    prisma.itemCheckResult.create.mockClear();
    fetcher.mockImplementationOnce(
      async () =>
        new Response(
          JSON.stringify({
            model: 'model',
            choices: [
              { finish_reason: 'stop', message: { content: '{"answer":"B"}' } },
            ],
          }),
          { status: 200 },
        ),
    );
    fetcher.mockImplementationOnce(
      async () => new Response('bad response', { status: 200 }),
    );
    await expect(
      new CheckIndependentAnswerUseCase(prisma as never).execute('batch', 'C1'),
    ).rejects.toThrow();
    expect(prisma.itemCheckResult.create).not.toHaveBeenCalled();
  });

  it('tự động dùng Gemini OpenAI-compatible khi chỉ cấu hình GEMINI_API_KEY', async () => {
    vi.stubEnv('GROQ_API_KEY', '');
    vi.stubEnv('AI_CHECK_BASE_URL', '');
    vi.stubEnv('AI_CHECK_API_KEY', '');
    vi.stubEnv('AI_CHECK_MODEL', '');
    vi.stubEnv('AI_CHECK_DELAY_MS', '0');
    vi.stubEnv('LITELLM_BASE_URL', '');
    vi.stubEnv('LITELLM_API_KEY', '');
    vi.stubEnv('LITELLM_MODEL', '');
    vi.stubEnv('GEMINI_API_KEY', 'gem-key');
    vi.stubEnv('GEMINI_MODEL', 'gemini-2.5-flash');
    const fetcher = vi.fn().mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            model: 'gemini-2.5-flash',
            choices: [
              {
                finish_reason: 'stop',
                message: {
                  content: JSON.stringify({
                    answer: 'A',
                    explanationSupportsAnswer: true,
                  }),
                },
              },
            ],
          }),
          { status: 200 },
        ),
    );
    vi.stubGlobal('fetch', fetcher);
    const prisma = makePrisma([
      {
        id: 'i1',
        content: 'Question',
        options: { A: 'one', B: 'two', C: 'three', D: 'four' },
        correctAnswer: 'A',
        explanation: { content: 'Why' },
        contentHash: 'hash',
      },
    ]);
    const result = await new CheckIndependentAnswerUseCase(
      prisma as never,
    ).execute('batch', 'C1');
    expect(result.flagged).toBe(0);
    expect(fetcher.mock.calls[0][0]).toBe(
      'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    );
    expect((fetcher.mock.calls[0][1] as RequestInit).headers).toEqual(
      expect.objectContaining({
        authorization: 'Bearer gem-key',
      }),
    );
  });

  it('bóc tách markdown code fence (```json ... ```) khi kiểm tra đáp án và lời giải', async () => {
    vi.stubEnv('GROQ_API_KEY', '');
    vi.stubEnv('AI_CHECK_BASE_URL', '');
    vi.stubEnv('AI_CHECK_API_KEY', '');
    vi.stubEnv('AI_CHECK_MODEL', '');
    vi.stubEnv('AI_CHECK_DELAY_MS', '0');
    vi.stubEnv('LITELLM_BASE_URL', 'https://example.invalid');
    vi.stubEnv('LITELLM_API_KEY', 'key');
    vi.stubEnv('LITELLM_MODEL', 'gemini-2.5-flash');
    const fetcher = vi
      .fn()
      .mockImplementationOnce(
        async () =>
          new Response(
            JSON.stringify({
              model: 'gemini-2.5-flash',
              choices: [
                {
                  finish_reason: 'stop',
                  message: { content: '```json\n{"answer":"A"}\n```' },
                },
              ],
            }),
            { status: 200 },
          ),
      )
      .mockImplementationOnce(
        async () =>
          new Response(
            JSON.stringify({
              model: 'gemini-2.5-flash',
              choices: [
                {
                  finish_reason: 'stop',
                  message: {
                    content: '```json\n{"explanationSupportsAnswer":true}\n```',
                  },
                },
              ],
            }),
            { status: 200 },
          ),
      );
    vi.stubGlobal('fetch', fetcher);
    const prisma = makePrisma([
      {
        id: 'i2',
        content: 'Question fenced',
        options: { A: 'one', B: 'two', C: 'three', D: 'four' },
        correctAnswer: 'A',
        explanation: { content: 'Why fenced' },
        contentHash: 'hash',
      },
    ]);
    const result = await new CheckIndependentAnswerUseCase(
      prisma as never,
    ).execute('batch', 'C1');
    expect(result).toEqual({ checked: 1, flagged: 0 });
  });

  it('ưu tiên Groq và gom nhiều câu trong cùng lượt kiểm tra G5', async () => {
    vi.stubEnv('AI_CHECK_DELAY_MS', '0');
    vi.stubEnv('GROQ_API_KEY', 'gsk_check_key');
    vi.stubEnv('GROQ_MODEL', 'llama-3.3-70b-versatile');
    vi.stubEnv('AI_CHECK_BATCH_SIZE', '5');
    const fetcher = vi
      .fn()
      .mockImplementationOnce(
        async () =>
          new Response(
            JSON.stringify({
              model: 'llama-3.3-70b-versatile',
              choices: [
                {
                  finish_reason: 'stop',
                  message: {
                    content: JSON.stringify([
                      { id: 'q1', answer: 'A' },
                      { id: 'q2', answer: 'C' },
                    ]),
                  },
                },
              ],
            }),
            { status: 200 },
          ),
      )
      .mockImplementationOnce(
        async () =>
          new Response(
            JSON.stringify({
              model: 'llama-3.3-70b-versatile',
              choices: [
                {
                  finish_reason: 'stop',
                  message: {
                    content: JSON.stringify([
                      { id: 'q1', explanationSupportsAnswer: true },
                      { id: 'q2', explanationSupportsAnswer: true },
                    ]),
                  },
                },
              ],
            }),
            { status: 200 },
          ),
      );
    vi.stubGlobal('fetch', fetcher);
    const prisma = makePrisma([
      {
        id: 'q1',
        content: 'Q1',
        options: { A: 'one', B: 'two', C: 'three', D: 'four' },
        correctAnswer: 'A',
        explanation: { content: 'Why 1' },
        contentHash: 'h1',
      },
      {
        id: 'q2',
        content: 'Q2',
        options: { A: 'a', B: 'b', C: 'c', D: 'd' },
        correctAnswer: 'B',
        explanation: { content: 'Why 2' },
        contentHash: 'h2',
      },
    ]);
    const result = await new CheckIndependentAnswerUseCase(
      prisma as never,
    ).execute('batch', 'C3');
    expect(result).toEqual({ checked: 2, flagged: 1 });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls[0][0]).toBe(
      'https://api.groq.com/openai/v1/chat/completions',
    );
  });

  it('bỏ qua câu đã kiểm tra G5 khớp contentHash ở cùng checkpoint khi retry', async () => {
    vi.stubEnv('GROQ_API_KEY', 'gsk_check_key');
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    const doneHash = contentFingerprint({
      content: 'Done Q',
      options: { A: 'one', B: 'two', C: 'three', D: 'four' },
      correctAnswer: 'A',
      explanation: 'Done explanation',
    });
    const prisma = makePrisma([
      {
        id: 'done-1',
        content: 'Done Q',
        options: { A: 'one', B: 'two', C: 'three', D: 'four' },
        correctAnswer: 'A',
        explanation: { content: 'Done explanation' },
        contentHash: doneHash,
        checkResults: [
          {
            contentHash: doneHash,
            reasonCodes: ['INDEPENDENT_ANSWER_CHECKED'],
          },
        ],
      },
    ]);
    const result = await new CheckIndependentAnswerUseCase(
      prisma as never,
    ).execute('batch', 'C1');
    expect(result).toEqual({ checked: 1, flagged: 0 });
    expect(fetcher).not.toHaveBeenCalled();
  });
});
