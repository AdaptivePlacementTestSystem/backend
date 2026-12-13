import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { ReassignConfirmerUseCase } from './reassign-confirmer.use-case';

const OLD_B = '11111111-1111-4111-8111-111111111111';
const NEW_B = '22222222-2222-4222-8222-222222222222';

function createMocks() {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    itemBatch: {
      findUnique: vi
        .fn()
        .mockResolvedValue({ status: 'IN_REVIEW', confirmerId: OLD_B }),
      update: vi.fn().mockResolvedValue({}),
    },
    user: { findFirst: vi.fn().mockResolvedValue({ id: NEW_B }) },
    item: {
      count: vi.fn().mockResolvedValue(0),
      findMany: vi.fn().mockResolvedValue([{ id: 'i1' }, { id: 'i2' }]),
      updateMany: vi.fn().mockResolvedValue({ count: 2 }),
    },
    itemReviewEvent: { create: vi.fn().mockResolvedValue({}) },
    reviewNoticeOutbox: { create: vi.fn().mockResolvedValue({}) },
  };
  const prisma = {
    $transaction: vi.fn((fn: (client: typeof tx) => unknown) => fn(tx)),
  };
  return {
    useCase: new ReassignConfirmerUseCase(prisma as never),
    prisma,
    tx,
  };
}

describe('ReassignConfirmerUseCase', () => {
  it('từ chối đầu vào không hợp lệ, sai trạng thái, trùng GV B cũ hoặc trùng GV A', async () => {
    const { useCase, tx } = createMocks();
    await expect(
      useCase.execute('b1', 'adm', { toConfirmerId: 'bad', reason: 'ok' }),
    ).rejects.toThrow(BadRequestException);

    tx.itemBatch.findUnique.mockResolvedValueOnce(null);
    await expect(
      useCase.execute('b1', 'adm', { toConfirmerId: NEW_B, reason: 'bận' }),
    ).rejects.toThrow(NotFoundException);

    tx.itemBatch.findUnique.mockResolvedValueOnce({
      status: 'DONE',
      confirmerId: OLD_B,
    });
    await expect(
      useCase.execute('b1', 'adm', { toConfirmerId: NEW_B, reason: 'bận' }),
    ).rejects.toThrow(ConflictException);

    await expect(
      useCase.execute('b1', 'adm', { toConfirmerId: OLD_B, reason: 'trùng' }),
    ).rejects.toThrow(BadRequestException);

    tx.user.findFirst.mockResolvedValueOnce(null);
    await expect(
      useCase.execute('b1', 'adm', { toConfirmerId: NEW_B, reason: 'bận' }),
    ).rejects.toThrow(BadRequestException);

    tx.item.count.mockResolvedValueOnce(1);
    await expect(
      useCase.execute('b1', 'adm', { toConfirmerId: NEW_B, reason: 'bận' }),
    ).rejects.toThrow(ConflictException);

    tx.item.findMany.mockResolvedValueOnce([]);
    await expect(
      useCase.execute('b1', 'adm', { toConfirmerId: NEW_B, reason: 'bận' }),
    ).rejects.toThrow(ConflictException);
  });

  it('thay GV B thành công, ghi audit event, outbox và xử lý lỗi P2034', async () => {
    const { useCase, prisma, tx } = createMocks();
    const res = await useCase.execute('b1', 'adm', {
      toConfirmerId: NEW_B,
      reason: 'GV B cũ nghỉ phép',
    });
    expect(res).toEqual({ confirmerId: NEW_B, affected: 2 });
    expect(tx.itemBatch.update).toHaveBeenCalledWith({
      where: { id: 'b1' },
      data: { confirmerId: NEW_B },
    });
    expect(tx.itemReviewEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: 'REASSIGN_CONFIRMER' }),
      }),
    );
    expect(tx.reviewNoticeOutbox.create).toHaveBeenCalledWith({
      data: { batchId: 'b1', recipientId: NEW_B },
    });

    prisma.$transaction.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('conflict', {
        code: 'P2034',
        clientVersion: '6.0.0',
      }),
    );
    await expect(
      useCase.execute('b1', 'adm', { toConfirmerId: NEW_B, reason: 'retry' }),
    ).rejects.toThrow(ConflictException);
  });
});
