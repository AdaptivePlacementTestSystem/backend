import { Logger } from '@nestjs/common';
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export interface AiProviderErrorLog {
  endpoint: 'chat/completions' | 'embeddings';
  baseUrl: string;
  model: string;
  errorCode: string;
  httpStatus?: number;
  finishReason?: string;
  providerDetail?: string;
}

const logger = new Logger('AiProvider');

function sanitizeHost(baseUrl: string): string {
  try {
    const parsed = new URL(baseUrl);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return 'invalid-url';
  }
}

/** Trích gọn thông báo lỗi từ JSON của Google/Groq/OpenAI (tối đa 300 ký tự, không log prompt/key). */
export function extractProviderErrorSnippet(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    const root = Array.isArray(parsed) ? parsed[0] : parsed;
    if (root && typeof root === 'object') {
      const err = (root as Record<string, unknown>).error;
      if (err && typeof err === 'object') {
        const rec = err as Record<string, unknown>;
        const parts = [rec.status, rec.code, rec.message]
          .filter((v) => typeof v === 'string' || typeof v === 'number')
          .map((v) => String(v));
        if (parts.length) return parts.join(' | ').slice(0, 300);
      }
    }
  } catch {
    /* fallback sang chuỗi ngắn bên dưới */
  }
  return trimmed.replace(/\s+/g, ' ').slice(0, 200);
}

/** Ghi log lỗi AI có cấu trúc ra Nest Logger và (nếu cấu hình AI_ERROR_LOG_FILE) lưu vào file JSONL. */
export function logAiProviderError(entry: AiProviderErrorLog): void {
  const record = {
    ts: new Date().toISOString(),
    endpoint: entry.endpoint,
    host: sanitizeHost(entry.baseUrl),
    model: entry.model,
    errorCode: entry.errorCode,
    ...(entry.httpStatus !== undefined ? { httpStatus: entry.httpStatus } : {}),
    ...(entry.finishReason ? { finishReason: entry.finishReason } : {}),
    ...(entry.providerDetail ? { providerDetail: entry.providerDetail } : {}),
  };
  if (process.env.NODE_ENV !== 'test') {
    logger.error(JSON.stringify(record));
  }
  const logFile = process.env.AI_ERROR_LOG_FILE?.trim();
  if (!logFile || process.env.NODE_ENV === 'test') return;
  try {
    mkdirSync(dirname(logFile), { recursive: true });
    appendFileSync(logFile, `${JSON.stringify(record)}\n`, 'utf8');
  } catch {
    /* không làm gián đoạn luồng chính nếu đĩa không ghi được */
  }
}
