import { describe, expect, it, vi } from 'vitest';
import { PrismaItemRepository } from './prisma-item.repository';

describe('PrismaItemRepository.findAll', () => {
  it('tìm kiếm từ khóa thường theo content và topicTag, không thêm điều kiện id', async () => {
    const prisma = {
      item: {
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
      },
    };
    const repo = new PrismaItemRepository(prisma as never);

    await repo.findAll({ q: '  present tense  ' });

    expect(prisma.item.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            {
              OR: [
                { content: { contains: 'present tense', mode: 'insensitive' } },
                {
                  topicTag: { contains: 'present tense', mode: 'insensitive' },
                },
              ],
            },
          ],
        },
      }),
    );
  });

  it('tìm kiếm bằng UUID hợp lệ thêm điều kiện { id: q } vào mảng OR', async () => {
    const uuid = '11111111-2222-4333-8444-555555555555';
    const prisma = {
      item: {
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
      },
    };
    const repo = new PrismaItemRepository(prisma as never);

    await repo.findAll({ q: `  ${uuid}  ` });

    expect(prisma.item.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            {
              OR: [
                { content: { contains: uuid, mode: 'insensitive' } },
                { topicTag: { contains: uuid, mode: 'insensitive' } },
                { id: uuid },
              ],
            },
          ],
        },
      }),
    );
  });
});
