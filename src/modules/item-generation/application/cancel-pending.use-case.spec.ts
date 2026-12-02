import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { CancelPendingUseCase } from './cancel-pending.use-case';

function createMocks() {
  const tx = {
    itemBatch: {
      findUnique: vi.fn().mockResolvedValue({ status: 'IN_REVIEW' }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    item: {
      findMany: vi.fn().mockResolvedValue([
        { id: 'i1', status: 'DRAFT' },
        { id: 'i2', status: 'FIRST_APPROVED' },
      ]),
      updateMany: vi.fn().mockResolvedValue({ count: 2 }),
      count: vi.fn().mockResolvedValue(1),
    },
    itemReviewEvent: { create: vi.fn().mockResolvedValue({}) },
  };
  const prisma = {
    $transaction: vi.fn((fn: (client: typeof tx) => unknown) => fn(tx)),
  };
  return { useCase: new CancelPendingUseCase(prisma as never), prisma, tx };
}

describe('CancelPendingUseCase', () => {
  it('kiểm tra lý do, trạng thái lô và số câu tồn đọng', async () => {
    const { useCase, tx } = createMocks();
    await expect(useCase.execute('b1', 'adm', '   ')).rejects.toThrow(
      BadRequestException,
    );

    tx.itemBatch.findUnique.mockResolvedValueOnce(null);
    await expect(useCase.execute('b1', 'adm', 'hủy')).rejects.toThrow(
      NotFoundException,
    );

    tx.itemBatch.findUnique.mockResolvedValueOnce({ status: 'DONE' });
    await expect(useCase.execute('b1', 'adm', 'hủy')).rejects.toThrow(
      ConflictException,
    );

    tx.item.findMany.mockResolvedValueOnce([]);
    await expect(useCase.execute('b1', 'adm', 'hủy')).rejects.toThrow(
      ConflictException,
    );
  });

  it('hủy các câu tồn đọng, chuyển READY_TO_FINALIZE hoặc DONE và xử lý P2034', async () => {
    const { useCase, prisma, tx } = createMocks();
    const res1 = await useCase.execute('b1', 'adm', 'Quá hạn duyệt');
    expect(res1).toEqual({
      cancelled: 2,
      counts: { DRAFT: 1, FIRST_APPROVED: 1 },
      status: 'READY_TO_FINALIZE',
    });
    expect(tx.itemReviewEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: 'CANCEL_PENDING' }),
      }),
    );

    // Không có câu SECOND_APPROVED -> chuyển DONE
    tx.item.count.mockResolvedValueOnce(0);
    const res2 = await useCase.execute('b1', 'adm', 'Hủy hết');
    expect(res2.status).toBe('DONE');

    prisma.$transaction.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('conflict', {
        code: 'P2034',
        clientVersion: '6.0.0',
      }),
    );
    await expect(useCase.execute('b1', 'adm', 'retry')).rejects.toThrow(
      ConflictException,
    );
  });
});
