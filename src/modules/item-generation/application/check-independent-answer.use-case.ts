import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../../../shared/prisma/prisma.service';
import { LiteLlmClient } from '../../llm-gateway/infrastructure/litellm-client';
import {
  resolveCheckGatewayConfig,
  stripJsonFences,
} from '../../llm-gateway/infrastructure/openai-compatible-url';
import { contentFingerprint } from '../domain/content-fingerprint';
import { Prisma } from '@prisma/client';
import { assertJobLease, type JobLease } from '../infrastructure/job-lease';
import { reserveAiCall } from '../infrastructure/ai-budget';

type PreparedCheckItem = {
  id: string;
  content: string;
  options: Record<string, string>;
  correctAnswer: string;
  explanation: string;
  fingerprint: string;
};

function parseBatchResultMap<T>(
  raw: string,
  expectedIds: string[],
  errorMessage: string,
  extractValue: (entry: Record<string, unknown>) => T | undefined,
): Map<string, T> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripJsonFences(raw));
  } catch {
    throw new ServiceUnavailableException(errorMessage);
  }
  const entries = Array.isArray(parsed)
    ? parsed
    : expectedIds.length === 1 && parsed && typeof parsed === 'object'
      ? [{ id: expectedIds[0], ...(parsed as Record<string, unknown>) }]
      : null;
  if (!entries || entries.length !== expectedIds.length)
    throw new ServiceUnavailableException(errorMessage);
  const expectedSet = new Set(expectedIds);
  const map = new Map<string, T>();
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object')
      throw new ServiceUnavailableException(errorMessage);
    const record = entry as Record<string, unknown>;
    const id = record.id;
    const value = extractValue(record);
    if (
      typeof id !== 'string' ||
      !expectedSet.has(id) ||
      map.has(id) ||
      value === undefined
    )
      throw new ServiceUnavailableException(errorMessage);
    map.set(id, value);
  }
  return map;
}

/** G5: yêu cầu mô hình tự chọn đáp án (nhóm tối đa AI_CHECK_BATCH_SIZE câu/lượt), không gửi đáp án do người tạo cung cấp. */
@Injectable()
export class CheckIndependentAnswerUseCase {
  constructor(private readonly prisma: PrismaService) {}

  private async writeWithLease<T>(
    lease: JobLease | undefined,
    action: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    if (!lease) return action(this.prisma);
    return this.prisma.$transaction(async (tx) => {
      await assertJobLease(tx, lease);
      return action(tx);
    });
  }

  async execute(
    batchId: string,
    checkpoint: 'C1' | 'C2' | 'C3',
    lease?: JobLease,
  ) {
    if (lease && lease.batchId !== batchId)
      throw new Error('JOB_BATCH_MISMATCH');
    const { baseUrl, apiKey, model } = resolveCheckGatewayConfig(process.env);
    if (!baseUrl || !apiKey || !model)
      throw new ServiceUnavailableException(
        'Chưa cấu hình dịch vụ AI kiểm tra đáp án; hãy thử lại sau',
      );
    const batchSize = Number(process.env.AI_CHECK_BATCH_SIZE ?? 5);
    if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 10)
      throw new ServiceUnavailableException(
        'Cấu hình AI_CHECK_BATCH_SIZE không hợp lệ',
      );
    const delayMs = Number(process.env.AI_CHECK_DELAY_MS ?? 0);
    if (!Number.isInteger(delayMs) || delayMs < 0 || delayMs > 60000)
      throw new ServiceUnavailableException(
        'Cấu hình AI_CHECK_DELAY_MS không hợp lệ',
      );
    const client = new LiteLlmClient({
      baseUrl,
      apiKey,
      model,
      timeoutMs: 90000,
      maxPromptChars: 20000,
      maxResponseBytes: 262144,
      maxOutputTokens: 2048,
    });
    const items = await this.prisma.item.findMany({
      where: {
        batchId,
        status: checkpoint === 'C3' ? 'SECOND_APPROVED' : 'DRAFT',
      },
      select: {
        id: true,
        content: true,
        options: true,
        correctAnswer: true,
        contentHash: true,
        explanation: { select: { content: true } },
        checkResults: {
          where: { checkpoint },
          select: { contentHash: true, reasonCodes: true },
        },
      },
    });
    const prepared: PreparedCheckItem[] = [];
    for (const item of items) {
      if (
        !item.explanation?.content ||
        !item.options ||
        typeof item.options !== 'object' ||
        Array.isArray(item.options) ||
        ['A', 'B', 'C', 'D'].some(
          (key) =>
            typeof (item.options as Record<string, unknown>)[key] !== 'string',
        )
      )
        throw new ServiceUnavailableException(
          'Câu hỏi thiếu dữ liệu kiểm tra; chưa thể giao việc',
        );
      const options = item.options as Record<string, string>;
      const fingerprint = contentFingerprint({
        content: item.content,
        options,
        correctAnswer: item.correctAnswer,
        explanation: item.explanation.content,
      });
      if (fingerprint !== item.contentHash) {
        const updated = await this.writeWithLease(lease, (tx) =>
          tx.item.updateMany({
            where: {
              id: item.id,
              status: checkpoint === 'C3' ? 'SECOND_APPROVED' : 'DRAFT',
              contentHash: item.contentHash,
            },
            data: { contentHash: fingerprint },
          }),
        );
        if (updated.count !== 1)
          throw new ServiceUnavailableException(
            'Câu hỏi đã thay đổi, vui lòng kiểm tra lại',
          );
      }
      const alreadyChecked = (item.checkResults ?? []).some(
        (res) =>
          res.contentHash === fingerprint &&
          res.reasonCodes.includes('INDEPENDENT_ANSWER_CHECKED'),
      );
      if (alreadyChecked) continue;
      prepared.push({
        id: item.id,
        content: item.content,
        options,
        correctAnswer: item.correctAnswer,
        explanation: item.explanation.content,
        fingerprint,
      });
    }

    let flagged = 0;
    let callsSent = 0;
    for (let offset = 0; offset < prepared.length; offset += batchSize) {
      const chunk = prepared.slice(offset, offset + batchSize);
      const chunkIds = chunk.map((entry) => entry.id);

      if (callsSent > 0 && delayMs > 0)
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      await reserveAiCall(this.prisma, batchId, lease);
      callsSent++;
      const result = await client.generate(
        `Choose the best answer independently for each English question. Return a JSON array only with one object per question: [{"id":"<question id>","answer":"A|B|C|D"}]. Questions: ${JSON.stringify(chunk.map(({ id, content, options }) => ({ id, content, options })))}`,
      );
      const answerMap = parseBatchResultMap(
        result.content,
        chunkIds,
        'Dịch vụ AI trả kết quả kiểm tra đáp án không hợp lệ',
        (entry) =>
          typeof entry.answer === 'string' &&
          ['A', 'B', 'C', 'D'].includes(entry.answer)
            ? entry.answer
            : undefined,
      );

      if (delayMs > 0)
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      await reserveAiCall(this.prisma, batchId, lease);
      callsSent++;
      const explanationResult = await client.generate(
        `For each item, does the explanation support the independently selected answer? Return a JSON array only with one object per item: [{"id":"<item id>","explanationSupportsAnswer":true|false}]. Data: ${JSON.stringify(chunk.map((entry) => ({ id: entry.id, content: entry.content, options: entry.options, selectedAnswer: answerMap.get(entry.id), explanation: entry.explanation })))}`,
      );
      const explanationMap = parseBatchResultMap(
        explanationResult.content,
        chunkIds,
        'Dịch vụ AI trả kết quả kiểm tra lời giải không hợp lệ',
        (entry) =>
          typeof entry.explanationSupportsAnswer === 'boolean'
            ? entry.explanationSupportsAnswer
            : undefined,
      );

      for (const entry of chunk) {
        const mismatch =
          answerMap.get(entry.id) !== entry.correctAnswer ||
          !explanationMap.get(entry.id);
        if (mismatch) flagged++;
        await this.writeWithLease(lease, (tx) =>
          tx.itemCheckResult.create({
            data: {
              itemId: entry.id,
              checkpoint,
              contentHash: entry.fingerprint,
              level: mismatch ? 'SOFT' : 'PASS',
              reasonCodes: mismatch
                ? ['INDEPENDENT_ANSWER_CHECKED', 'INDEPENDENT_ANSWER_MISMATCH']
                : ['INDEPENDENT_ANSWER_CHECKED'],
            },
          }),
        );
      }
    }
    return { checked: items.length, flagged };
  }
}
