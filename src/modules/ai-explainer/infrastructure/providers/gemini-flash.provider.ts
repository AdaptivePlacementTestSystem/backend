import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LiteLlmClient } from '../../../llm-gateway/infrastructure/litellm-client';
import { resolveGatewayConfig } from '../../../llm-gateway/infrastructure/openai-compatible-url';

export interface ExplanationContentSchema {
  v: number;
  general: string;
  options: {
    A: string;
    B: string;
    C: string;
    D: string;
  };
}

function stripJsonFences(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return match ? match[1].trim() : trimmed;
}

function parseExplanationJson(raw: string): ExplanationContentSchema | null {
  try {
    const data = JSON.parse(stripJsonFences(raw)) as Record<string, unknown>;
    if (!data || typeof data !== 'object') return null;
    const general = typeof data.general === 'string' ? data.general.trim() : '';
    const opts = data.options as Record<string, unknown> | undefined;
    if (!general || !opts || typeof opts !== 'object') return null;
    const keys = ['A', 'B', 'C', 'D'] as const;
    const parsedOptions = {} as Record<(typeof keys)[number], string>;
    for (const k of keys) {
      const val = typeof opts[k] === 'string' ? opts[k].trim() : '';
      if (!val) return null;
      parsedOptions[k] = val;
    }
    return { v: 1, general, options: parsedOptions };
  } catch {
    return null;
  }
}

@Injectable()
export class GeminiFlashProvider {
  private readonly logger = new Logger(GeminiFlashProvider.name);

  constructor(private readonly configService: ConfigService) {}

  async generateExplanation(params: {
    content: string;
    options: Record<string, string>;
    correctAnswer: string;
    skill: string;
  }): Promise<string> {
    const fallbackSchema: ExplanationContentSchema = {
      v: 1,
      general: `Đáp án đúng là ${params.correctAnswer}. Phương án này chính xác nhất về mặt ngữ nghĩa và quy tắc ngữ pháp của kỹ năng ${params.skill}.`,
      options: {
        A:
          params.correctAnswer === 'A'
            ? 'Đáp án đúng theo ngữ cảnh câu hỏi.'
            : 'Phương án này không phù hợp với cấu trúc câu.',
        B:
          params.correctAnswer === 'B'
            ? 'Đáp án đúng theo ngữ cảnh câu hỏi.'
            : 'Phương án này không phù hợp với ngữ cảnh ngữ pháp.',
        C:
          params.correctAnswer === 'C'
            ? 'Đáp án đúng theo ngữ cảnh câu hỏi.'
            : 'Phương án này sai về cách dùng từ hoặc chia thì.',
        D:
          params.correctAnswer === 'D'
            ? 'Đáp án đúng theo ngữ cảnh câu hỏi.'
            : 'Phương án này không hợp nghĩa với chủ ngữ.',
      },
    };

    const gateway = resolveGatewayConfig({
      LITELLM_BASE_URL:
        this.configService.get<string>('LITELLM_BASE_URL') ??
        process.env.LITELLM_BASE_URL,
      LITELLM_MODEL:
        this.configService.get<string>('LITELLM_MODEL') ??
        process.env.LITELLM_MODEL,
      LITELLM_API_KEY:
        this.configService.get<string>('LITELLM_API_KEY') ??
        process.env.LITELLM_API_KEY,
      GEMINI_API_KEY:
        this.configService.get<string>('gemini.apiKey') ??
        this.configService.get<string>('GEMINI_API_KEY') ??
        process.env.GEMINI_API_KEY,
      GEMINI_MODEL:
        this.configService.get<string>('gemini.model') ??
        this.configService.get<string>('GEMINI_MODEL') ??
        process.env.GEMINI_MODEL,
    });

    if (!gateway.baseUrl || !gateway.apiKey || !gateway.model) {
      this.logger.warn(
        'Chưa cấu hình dịch vụ LLM (LITELLM_* hoặc GEMINI_API_KEY). Trả về giải thích dự phòng chuẩn hóa.',
      );
      return JSON.stringify(fallbackSchema);
    }

    const prompt = [
      `Bạn là giảng viên tiếng Anh. Hãy giải thích ngắn gọn bằng tiếng Việt cho câu hỏi trắc nghiệm kỹ năng ${params.skill} sau đây.`,
      `Câu hỏi: ${params.content}`,
      `Phương án: ${JSON.stringify(params.options)}`,
      `Đáp án đúng: ${params.correctAnswer}`,
      'Chỉ trả về một đối tượng JSON hợp lệ (không kèm markdown hay chữ thừa) theo đúng cấu trúc:',
      '{"v":1,"general":"Giải thích tổng quan tại sao đáp án đúng","options":{"A":"...","B":"...","C":"...","D":"..."}}',
    ].join('\n');

    try {
      const client = new LiteLlmClient({
        baseUrl: gateway.baseUrl,
        apiKey: gateway.apiKey,
        model: gateway.model,
        timeoutMs: 30000,
        maxPromptChars: 10000,
        maxResponseBytes: 65536,
        maxOutputTokens: 1024,
      });
      const result = await client.generate(prompt);
      const parsed = parseExplanationJson(result.content);
      if (!parsed) {
        this.logger.warn(
          'Phản hồi LLM không đúng định dạng JSON giải thích; sử dụng giải thích dự phòng.',
        );
        return JSON.stringify(fallbackSchema);
      }
      return JSON.stringify(parsed);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.error(`Lỗi gọi LLM Gateway khi sinh giải thích: ${msg}`);
      return JSON.stringify(fallbackSchema);
    }
  }
}
