import { describe, it, expect, vi } from 'vitest';
import { ListReportExamRoundsUseCase } from './list-report-exam-rounds.use-case';

describe('ListReportExamRoundsUseCase', () => {
  it('trả danh sách kỳ thi (id, name) mới nhất trước để đổ bộ lọc báo cáo', async () => {
    const prisma = {
      examRound: {
        findMany: vi.fn().mockResolvedValue([{ id: 'round-2', name: 'Kỳ 2' }]),
      },
    };
    const useCase = new ListReportExamRoundsUseCase(prisma as any);

    const result = await useCase.execute();

    expect(result).toEqual([{ id: 'round-2', name: 'Kỳ 2' }]);
    expect(prisma.examRound.findMany).toHaveBeenCalledWith({
      select: { id: true, name: true },
      orderBy: { opensAt: 'desc' },
    });
  });
});
