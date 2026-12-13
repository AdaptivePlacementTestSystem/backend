import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { AssignmentPreviewUseCase } from './assignment-preview.use-case';

const GV1 = '11111111-1111-4111-8111-111111111111';
const GV2 = '22222222-2222-4222-8222-222222222222';

function createMocks() {
  const tx = {
    itemBatch: {
      findUnique: vi.fn().mockResolvedValue({ status: 'READY_TO_ASSIGN' }),
    },
    user: { count: vi.fn().mockResolvedValue(2) },
    item: {
      findMany: vi.fn().mockResolvedValue([
        {
          id: 'i1',
          content: 'Q1',
          skill: 'GRAMMAR',
          cefrTarget: 'A1',
          createdAt: new Date('2026-11-01T00:00:00Z'),
        },
        {
          id: 'i2',
          content: 'Q2',
          skill: 'VOCABULARY',
          cefrTarget: 'A2',
          createdAt: new Date('2026-11-01T00:01:00Z'),
        },
      ]),
    },
  };
  const prisma = {
    $transaction: vi.fn((fn: (client: typeof tx) => unknown) => fn(tx)),
  };
  return { useCase: new AssignmentPreviewUseCase(prisma as never), tx };
}

describe('AssignmentPreviewUseCase', () => {
  it('từ chối danh sách GV A không hợp lệ, lô sai trạng thái hoặc không có câu DRAFT', async () => {
    const { useCase, tx } = createMocks();
    await expect(useCase.execute('b1', [])).rejects.toThrow(
      BadRequestException,
    );
    await expect(useCase.execute('b1', [GV1, GV1])).rejects.toThrow(
      BadRequestException,
    );

    tx.itemBatch.findUnique.mockResolvedValueOnce(null);
    await expect(useCase.execute('b1', [GV1, GV2])).rejects.toThrow(
      NotFoundException,
    );

    tx.itemBatch.findUnique.mockResolvedValueOnce({ status: 'IN_REVIEW' });
    await expect(useCase.execute('b1', [GV1, GV2])).rejects.toThrow(
      ConflictException,
    );

    tx.user.count.mockResolvedValueOnce(1);
    await expect(useCase.execute('b1', [GV1, GV2])).rejects.toThrow(
      BadRequestException,
    );

    tx.item.findMany.mockResolvedValueOnce([]);
    await expect(useCase.execute('b1', [GV1, GV2])).rejects.toThrow(
      ConflictException,
    );
  });

  it('chia đều vòng tròn theo thứ tự xác định và sinh batchRevision', async () => {
    const { useCase } = createMocks();
    const res = await useCase.execute('b1', [GV1, GV2]);
    expect(res.batchRevision).toBeTruthy();
    expect(res.assignments).toHaveLength(2);
    expect(res.assignments.map((a) => a.reviewerId)).toEqual([GV1, GV2]);
  });
});
