import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { ReassignBatchUseCase } from './reassign-batch.use-case';

const oldTeacher = '11111111-1111-4111-8111-111111111111';
const newTeacher = '22222222-2222-4222-8222-222222222222';
const confirmer = '33333333-3333-4333-8333-333333333333';
const input = {
  fromAssigneeId: oldTeacher,
  toAssigneeId: newTeacher,
  reason: 'Đổi người xử lý',
};
function setup() {
  const tx = {
    itemBatch: {
      findUnique: vi
        .fn()
        .mockResolvedValue({ status: 'IN_REVIEW', confirmerId: confirmer }),
    },
    user: { findFirst: vi.fn().mockResolvedValue({ id: newTeacher }) },
    item: {
      findMany: vi.fn().mockResolvedValue([{ id: 'i1' }, { id: 'i2' }]),
      updateMany: vi.fn().mockResolvedValue({ count: 2 }),
    },
    itemReviewEvent: { createMany: vi.fn() },
  };
  const notifications = { assigned: vi.fn().mockResolvedValue(undefined) };
  return {
    tx,
    notifications,
    service: new ReassignBatchUseCase(
      { $transaction: (fn: (tx: unknown) => unknown) => fn(tx) } as never,
      notifications as never,
    ),
  };
}
describe('giao lại câu DRAFT', () => {
  it('yêu cầu lý do giao lại', async () => {
    const { service, tx } = setup();
    await expect(
      service.execute('batch', 'admin', { ...input, reason: '  ' }),
    ).rejects.toThrow();
    expect(tx.item.updateMany).not.toHaveBeenCalled();
  });
  it('đổi GV A, giữ GV B và hạn; ghi audit mỗi câu', async () => {
    const { service, tx, notifications } = setup();
    await expect(service.execute('batch', 'admin', input)).resolves.toEqual({
      reassigned: 2,
    });
    expect(tx.item.findMany).toHaveBeenCalledWith({
      where: { batchId: 'batch', status: 'DRAFT', reviewerId: oldTeacher },
      select: { id: true },
    });
    expect(tx.item.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          reviewerId: newTeacher,
          firstAssignmentNoticeSent: false,
          firstReminderSent: false,
        },
      }),
    );
    expect(tx.itemReviewEvent.createMany).toHaveBeenCalledWith({
      data: ['i1', 'i2'].map((itemId) => ({
        batchId: 'batch',
        itemId,
        actorId: 'admin',
        action: 'REASSIGN',
        details: input,
      })),
    });
    expect(notifications.assigned).toHaveBeenCalledWith('batch');
  });
  it('chặn chọn GV B làm A', async () => {
    const { service, tx } = setup();
    await expect(
      service.execute('batch', 'admin', { ...input, toAssigneeId: confirmer }),
    ).rejects.toThrow();
    expect(tx.item.updateMany).not.toHaveBeenCalled();
  });
  it('không giao lại câu đã loại hoặc đã qua vòng A (thông báo tiếng Việt)', async () => {
    const { service, tx } = setup();
    tx.item.findMany.mockResolvedValue([]);
    await expect(service.execute('batch', 'admin', input)).rejects.toThrow(
      'Không có câu chưa duyệt để giao lại',
    );
    expect(tx.item.updateMany).not.toHaveBeenCalled();
    expect(tx.itemReviewEvent.createMany).not.toHaveBeenCalled();
  });
  it('không ghi audit nếu câu thay đổi đồng thời', async () => {
    const { service, tx } = setup();
    tx.item.updateMany.mockResolvedValue({ count: 1 });
    await expect(service.execute('batch', 'admin', input)).rejects.toThrow();
    expect(tx.itemReviewEvent.createMany).not.toHaveBeenCalled();
  });
  it('tự thử lại khi gặp xung đột tuần tự hóa Prisma P2034 và giao lại thành công (Issue #83)', async () => {
    const p2034 = new Prisma.PrismaClientKnownRequestError(
      'Write conflict or deadlock',
      { code: 'P2034', clientVersion: '6.4.1' },
    );
    const { tx, notifications } = setup();
    const $transaction = vi
      .fn()
      .mockRejectedValueOnce(p2034)
      .mockImplementationOnce((fn: (client: unknown) => unknown) => fn(tx));
    const service = new ReassignBatchUseCase(
      { $transaction } as never,
      notifications as never,
    );

    await expect(service.execute('batch', 'admin', input)).resolves.toEqual({
      reassigned: 2,
    });
    expect($transaction).toHaveBeenCalledTimes(2);
    expect(notifications.assigned).toHaveBeenCalledWith('batch');
  });
  it('chuyển P2034 dai dẳng thành ConflictException (409) thay vì 500 (Issue #83)', async () => {
    const p2034 = new Prisma.PrismaClientKnownRequestError(
      'Write conflict or deadlock',
      { code: 'P2034', clientVersion: '6.4.1' },
    );
    const $transaction = vi.fn().mockRejectedValue(p2034);
    const service = new ReassignBatchUseCase({ $transaction } as never);

    await expect(service.execute('batch', 'admin', input)).rejects.toThrow(
      ConflictException,
    );
    expect($transaction).toHaveBeenCalledTimes(3);
  });
});
