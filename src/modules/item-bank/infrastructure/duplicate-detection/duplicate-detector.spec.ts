import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ItemStatus } from '@apt/shared-types';
import { PgTrgmDuplicateDetector } from './pg-trgm-duplicate-detector';
import { trigramSimilarity } from '../../../item-generation/domain/text-similarity';

describe('PgTrgmDuplicateDetector (T2)', () => {
  let prisma: any;
  let detector: PgTrgmDuplicateDetector;

  beforeEach(() => {
    prisma = {
      $queryRaw: vi.fn(),
      item: { findMany: vi.fn() },
    };
    detector = new PgTrgmDuplicateDetector(prisma);
  });

  it('dùng pg_trgm: trả câu gần nhất kèm điểm similarity', async () => {
    prisma.$queryRaw.mockResolvedValue([{ id: 'item-dup', score: '0.91' }]);

    const result = await detector.findNearest('Sample content', 'item-1');

    expect(result).toEqual({ id: 'item-dup', score: 0.91 });
    expect(prisma.item.findMany).not.toHaveBeenCalled();
  });

  it('pg_trgm không có kết quả: trả null', async () => {
    prisma.$queryRaw.mockResolvedValue([]);

    await expect(
      detector.findNearest('Sample content', 'item-1'),
    ).resolves.toBeNull();
  });

  it('pg_trgm trả score NULL: bỏ qua kết quả thay vì trả 0/NaN', async () => {
    prisma.$queryRaw.mockResolvedValue([{ id: 'item-dup', score: null }]);

    await expect(
      detector.findNearest('Sample content', 'item-1'),
    ).resolves.toBeNull();
    expect(prisma.item.findMany).not.toHaveBeenCalled();
  });

  it("pg_trgm trả score không hữu hạn ('NaN'): bỏ qua kết quả", async () => {
    prisma.$queryRaw.mockResolvedValue([{ id: 'item-dup', score: 'NaN' }]);

    await expect(
      detector.findNearest('Sample content', 'item-1'),
    ).resolves.toBeNull();
    expect(prisma.item.findMany).not.toHaveBeenCalled();
  });

  it('bỏ qua nội dung rỗng, không truy vấn DB', async () => {
    await expect(detector.findNearest('   ', 'item-1')).resolves.toBeNull();
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
    expect(prisma.item.findMany).not.toHaveBeenCalled();
  });

  it('fallback JS trigram khi pg_trgm ném lỗi (R20)', async () => {
    prisma.$queryRaw.mockRejectedValue(
      new Error('function similarity does not exist'),
    );
    prisma.item.findMany.mockResolvedValue([
      { id: 'item-far', content: 'Completely different wording here' },
      { id: 'item-near', content: 'The quick brown fox jumps over' },
      { id: 'item-mid', content: 'The quick brown fox sleeps' },
    ]);

    const content = 'the quick brown fox jumps over';
    const result = await detector.findNearest(content, 'item-1');

    expect(result).not.toBeNull();
    expect(result?.id).toBe('item-near');
    expect(result?.score).toBeCloseTo(
      trigramSimilarity(content, 'The quick brown fox jumps over'),
      6,
    );
  });

  it('fallback loại trừ chính câu đang sửa và câu REJECTED/AI_REJECTED', async () => {
    prisma.$queryRaw.mockRejectedValue(new Error('pg_trgm unavailable'));
    prisma.item.findMany.mockResolvedValue([]);

    await detector.findNearest('Sample content', 'item-uuid-1');

    expect(prisma.item.findMany).toHaveBeenCalledWith({
      where: {
        id: { not: 'item-uuid-1' },
        status: { notIn: [ItemStatus.REJECTED, ItemStatus.AI_REJECTED] },
      },
      select: { id: true, content: true },
    });
  });

  it('fallback không có ứng viên: trả null', async () => {
    prisma.$queryRaw.mockRejectedValue(new Error('pg_trgm unavailable'));
    prisma.item.findMany.mockResolvedValue([]);

    await expect(
      detector.findNearest('Sample content', 'item-1'),
    ).resolves.toBeNull();
  });
});
