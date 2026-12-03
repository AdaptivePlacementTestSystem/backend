import {
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { FinalCheckBatchUseCase } from './final-check-batch.use-case';

function createMocks() {
  const validItem = {
    id: '11111111-1111-4111-8111-111111111111',
    content: 'Choose the correct word to complete the sentence.',
    options: { A: 'go', B: 'goes', C: 'went', D: 'gone' },
    correctAnswer: 'A',
    skill: 'GRAMMAR',
    cefrTarget: 'B1',
    topicTag: 'tenses',
    contentHash: 'hash-1',
    explanation: { content: 'Because of present tense.' },
  };
  const tx = {
    itemBatch: {
      findUnique: vi.fn().mockResolvedValue({ status: 'READY_TO_FINALIZE' }),
      update: vi.fn().mockResolvedValue({}),
    },
    item: {
      findFirst: vi.fn().mockResolvedValue({
        id: 'bank-1',
        approvedAt: new Date('2026-11-01T00:00:00Z'),
      }),
      findMany: vi.fn().mockResolvedValue([validItem]),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    $queryRaw: vi.fn().mockResolvedValue([{ id: 'other-1', score: 0.2 }]),
    itemCheckResult: {
      create: vi.fn().mockResolvedValue({}),
      createMany: vi.fn().mockResolvedValue({ count: 1 }),
      findMany: vi.fn().mockResolvedValue([]),
    },
  };
  const prisma = {
    itemBatch: {
      findUnique: vi.fn().mockResolvedValue({ status: 'READY_TO_FINALIZE' }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    item: {
      findFirst: vi.fn().mockResolvedValue({
        id: 'bank-1',
        approvedAt: new Date('2026-11-01T00:00:00Z'),
      }),
    },
    $transaction: vi.fn((fn: (client: typeof tx) => unknown) => fn(tx)),
  };
  const semantic = { execute: vi.fn().mockResolvedValue({ skipped: false }) };
  const answer = { execute: vi.fn().mockResolvedValue({ flagged: 0 }) };
  const useCase = new FinalCheckBatchUseCase(
    prisma as never,
    semantic as never,
    answer as never,
  );
  return { useCase, prisma, tx, semantic, answer, validItem };
}

describe('FinalCheckBatchUseCase', () => {
  it('chặn khi lô không tồn tại, sai trạng thái, hoặc T3/G5/budget lỗi', async () => {
    const { useCase, prisma, semantic, answer } = createMocks();
    prisma.itemBatch.findUnique.mockResolvedValueOnce(null);
    await expect(useCase.execute('missing')).rejects.toThrow(NotFoundException);

    prisma.itemBatch.findUnique.mockResolvedValueOnce({ status: 'IN_REVIEW' });
    await expect(useCase.execute('b1')).rejects.toThrow(ConflictException);

    // Reset từ FINAL_CHECKED nhưng bị tranh chấp trạng thái
    prisma.itemBatch.findUnique.mockResolvedValueOnce({
      status: 'FINAL_CHECKED',
    });
    prisma.itemBatch.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(useCase.execute('b1')).rejects.toThrow(ConflictException);

    // T3 skipped -> 503
    semantic.execute.mockResolvedValueOnce({ skipped: true });
    await expect(useCase.execute('b1')).rejects.toThrow(
      ServiceUnavailableException,
    );

    // Budget exceeded -> 409
    answer.execute.mockRejectedValueOnce(new Error('AI_BUDGET_EXCEEDED'));
    await expect(useCase.execute('b1')).rejects.toThrow(ConflictException);
  });

  it('chặn khi ngân hàng thay đổi trong lúc chạy C3', async () => {
    const { useCase, tx } = createMocks();
    tx.item.findFirst.mockResolvedValueOnce({
      id: 'bank-2',
      approvedAt: new Date('2026-11-02T00:00:00Z'),
    });
    await expect(useCase.execute('b1')).rejects.toThrow(ConflictException);
  });

  it('kiểm tra thành công: ghi cờ SOFT gần trùng, loại HARD và mang cờ SOFT C1/C2 sang C3', async () => {
    const { useCase, prisma, tx, validItem } = createMocks();
    prisma.itemBatch.findUnique.mockResolvedValueOnce({
      status: 'PARTIALLY_IMPORTED',
    });
    tx.item.findMany.mockResolvedValueOnce([
      validItem,
      {
        ...validItem,
        id: '22222222-2222-4222-8222-222222222222',
        contentHash: 'hash-2',
      },
    ]);
    // Câu 1: gần trùng SOFT (0.7), Câu 2: trùng HARD (0.9)
    tx.$queryRaw
      .mockResolvedValueOnce([{ id: 'dup-soft', score: 0.7 }])
      .mockResolvedValueOnce([{ id: 'dup-hard', score: 0.9 }]);
    tx.itemCheckResult.findMany.mockResolvedValueOnce([
      {
        itemId: validItem.id,
        contentHash: 'hash-1',
        reasonCodes: ['DUPLICATE_SEMANTIC_SUSPECT'],
        suspectedDuplicateId: 'dup-sem',
      },
    ]);

    const res = await useCase.execute('b1');
    expect(res).toEqual({
      status: 'FINAL_CHECKED',
      checked: 2,
      hardRejected: 1,
      softFlagged: 1,
    });
    expect(tx.item.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: 'AI_REJECTED' } }),
    );
    expect(tx.itemCheckResult.create).toHaveBeenCalledTimes(1);
    expect(tx.itemCheckResult.createMany).toHaveBeenCalledTimes(2);
    expect(tx.itemBatch.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: 'FINAL_CHECKED' } }),
    );
  });
});
