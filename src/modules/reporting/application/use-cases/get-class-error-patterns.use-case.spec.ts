import { describe, it, expect, vi, beforeEach } from 'vitest';
import { GetClassErrorPatternsUseCase } from './get-class-error-patterns.use-case';
import { NotFoundException } from '@nestjs/common';

describe('GetClassErrorPatternsUseCase', () => {
  let useCase: GetClassErrorPatternsUseCase;
  let prisma: any;

  beforeEach(() => {
    prisma = {
      examRound: {
        findUnique: vi.fn(),
      },
      languageProfile: {
        findMany: vi.fn(),
      },
    };
    useCase = new GetClassErrorPatternsUseCase(prisma);
  });

  it('tổng hợp chính xác các error pattern từ profiles và tính đúng errorRate', async () => {
    prisma.languageProfile.findMany.mockResolvedValue([
      {
        errorPatterns: [
          {
            topicTag: 'past_simple',
            skill: 'GRAMMAR',
            itemsAttempted: 4,
            itemsIncorrect: 3,
          },
          {
            topicTag: 'collocation',
            skill: 'VOCABULARY',
            itemsAttempted: 2,
            itemsIncorrect: 1,
          },
        ],
      },
      {
        errorPatterns: [
          {
            topicTag: 'past_simple',
            skill: 'GRAMMAR',
            itemsAttempted: 2,
            itemsIncorrect: 2,
          },
        ],
      },
    ]);

    const result = await useCase.execute();

    expect(result).toHaveLength(2);
    // past_simple: studentCount=2, attempted=6, incorrect=5 -> rate = 5/6 = 83%
    const pastSimple = result.find((x) => x.topicTag === 'past_simple');
    expect(pastSimple).toBeDefined();
    expect(pastSimple?.studentCount).toBe(2);
    expect(pastSimple?.errorRate).toBe(83);

    // collocation: studentCount=1, attempted=2, incorrect=1 -> rate = 1/2 = 50%
    const collocation = result.find((x) => x.topicTag === 'collocation');
    expect(collocation).toBeDefined();
    expect(collocation?.studentCount).toBe(1);
    expect(collocation?.errorRate).toBe(50);

    // Sắp xếp: past_simple (83%) đứng trước collocation (50%)
    expect(result[0].topicTag).toBe('past_simple');
    // 1 hồ sơ mới nhất mỗi SV (Q-06a).
    expect(prisma.languageProfile.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [{ completedAt: 'desc' }, { id: 'desc' }],
        distinct: ['studentId'],
      }),
    );
  });

  it('tính đúng errorRate khi dữ liệu chứa itemsAttempted và correctCount từ luồng tính kết quả thật', async () => {
    prisma.languageProfile.findMany.mockResolvedValue([
      {
        errorPatterns: [
          {
            topicTag: 'conditionals',
            skill: 'GRAMMAR',
            itemsAttempted: 10,
            correctCount: 4,
            accuracyRate: 0.4,
            severity: 'MEDIUM',
          },
        ],
      },
    ]);

    const result = await useCase.execute();

    expect(result).toHaveLength(1);
    expect(result[0].topicTag).toBe('conditionals');
    expect(result[0].totalAttempted).toBe(10);
    expect(result[0].totalIncorrect).toBe(6);
    expect(result[0].errorRate).toBe(60); // 6 / 10 = 60%, không bị báo sai thành 10%
  });

  it('suy luận đúng skill cho record cũ thiếu skill thay vì fallback cứng GRAMMAR', async () => {
    prisma.languageProfile.findMany.mockResolvedValue([
      {
        errorPatterns: [
          { topic: 'past_simple', itemsAttempted: 2, itemsIncorrect: 1 },
          {
            topic: 'sustainable_vocab',
            itemsAttempted: 2,
            itemsIncorrect: 1,
          },
        ],
      },
    ]);

    const result = await useCase.execute();

    expect(result).toHaveLength(2);
    expect(result.find((x) => x.topicTag === 'past_simple')?.skill).toBe(
      'GRAMMAR',
    );
    expect(result.find((x) => x.topicTag === 'sustainable_vocab')?.skill).toBe(
      'VOCABULARY',
    );
    // Không được gộp nhầm 2 chủ điểm khác kỹ năng vào cùng một key
    expect(
      result.find((x) => x.topicTag === 'sustainable_vocab')?.skill,
    ).not.toBe('GRAMMAR');
  });

  it('lọc theo examRoundId: kiểm tra kỳ thi và ném 404 nếu không tìm thấy', async () => {
    prisma.examRound.findUnique.mockResolvedValue(null);

    await expect(useCase.execute('invalid-id')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('lọc theo examRoundId hợp lệ: vẫn áp 1 hồ sơ mới nhất mỗi SV', async () => {
    prisma.examRound.findUnique.mockResolvedValue({ id: 'round-1' });
    prisma.languageProfile.findMany.mockResolvedValue([]);

    await useCase.execute('round-1');

    expect(prisma.languageProfile.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { testSession: { examRoundId: 'round-1' } },
        orderBy: [{ completedAt: 'desc' }, { id: 'desc' }],
        distinct: ['studentId'],
      }),
    );
  });

  it('không có lỗi nào: trả về mảng rỗng', async () => {
    prisma.languageProfile.findMany.mockResolvedValue([]);

    const result = await useCase.execute();

    expect(result).toEqual([]);
  });
});
