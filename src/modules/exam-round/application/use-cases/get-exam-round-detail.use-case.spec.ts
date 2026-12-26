import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { ErrorCode } from '@apt/shared-types';
import { describe, expect, it, vi } from 'vitest';
import { UserRole } from '../../../auth/domain/enums/user-role.enum';
import { GetExamRoundDetailUseCase } from './get-exam-round-detail.use-case';

describe('GetExamRoundDetailUseCase', () => {
  const baseRound = {
    id: 'r1',
    name: 'Kỳ thi đầu khóa',
    opensAt: new Date(Date.now() - 60_000),
    closesAt: new Date(Date.now() + 3_600_000),
    durationMinutes: 45,
    status: 'OPEN',
    sessions: [] as Array<{ id: string; status: string }>,
  };

  it('ném 404 khi không tìm thấy kỳ thi', async () => {
    const prisma = {
      examRound: { findUnique: vi.fn().mockResolvedValue(null) },
    };
    await expect(
      new GetExamRoundDetailUseCase(prisma as never).execute('missing'),
    ).rejects.toThrow(NotFoundException);
  });

  it('S-M1: ẩn kỳ thi DRAFT với STUDENT (ném 404 trước khi kiểm tra participant)', async () => {
    const findParticipant = vi.fn();
    const prisma = {
      examRound: {
        findUnique: vi
          .fn()
          .mockResolvedValue({ ...baseRound, status: 'DRAFT' }),
      },
      examRoundParticipant: { findUnique: findParticipant },
    };
    await expect(
      new GetExamRoundDetailUseCase(prisma as never).execute(
        'r1',
        'stu-1',
        UserRole.STUDENT,
      ),
    ).rejects.toThrow(NotFoundException);
    expect(findParticipant).not.toHaveBeenCalled();
  });

  it('chặn 403 NOT_IN_ROUND nếu sinh viên không thuộc danh sách kỳ thi (Issue #23)', async () => {
    const prisma = {
      examRound: { findUnique: vi.fn().mockResolvedValue(baseRound) },
      examRoundParticipant: { findUnique: vi.fn().mockResolvedValue(null) },
    };
    const error = await new GetExamRoundDetailUseCase(prisma as never)
      .execute('r1', 'stu-1', UserRole.STUDENT)
      .catch((e) => e);

    expect(error).toBeInstanceOf(ForbiddenException);
    expect(error.getResponse()).toMatchObject({
      code: ErrorCode.NOT_IN_ROUND,
      message: 'Bạn không thuộc danh sách thi của kỳ này.',
    });
  });

  it('trả về chi tiết kỳ thi kèm activeSessionId cho sinh viên thuộc kỳ và admin', async () => {
    const prisma = {
      examRound: {
        findUnique: vi.fn().mockResolvedValue({
          ...baseRound,
          sessions: [{ id: 'sess-active', status: 'IN_PROGRESS' }],
        }),
      },
      examRoundParticipant: {
        findUnique: vi
          .fn()
          .mockResolvedValue({ roundId: 'r1', studentId: 'stu-1' }),
      },
    };
    const res = await new GetExamRoundDetailUseCase(prisma as never).execute(
      'r1',
      'stu-1',
      UserRole.STUDENT,
    );
    expect(res.title).toBe('Kỳ thi đầu khóa');
    expect(res.sessionStatus).toBe('IN_PROGRESS');
    expect(res.activeSessionId).toBe('sess-active');

    prisma.examRound.findUnique.mockResolvedValueOnce(baseRound);
    const adminRes = await new GetExamRoundDetailUseCase(
      prisma as never,
    ).execute('r1', 'adm-1', UserRole.ADMIN);
    expect(adminRes.sessionStatus).toBe('NOT_STARTED');
    expect(adminRes.activeSessionId).toBeUndefined();
  });
});
