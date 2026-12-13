import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { ErrorCode } from '@apt/shared-types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StartSessionUseCase } from './start-session.use-case';
import { SessionStatus } from '../../domain/entities/test-session.entity';

describe('StartSessionUseCase', () => {
  let useCase: StartSessionUseCase;
  let sessionRepository: any;
  let cacheService: any;
  let prisma: any;
  let configService: any;
  let sessionCleanupService: any;

  const validRound = (overrides: Record<string, unknown> = {}) => ({
    id: 'round-1',
    status: 'OPEN',
    opensAt: new Date(Date.now() - 60 * 60 * 1000),
    closesAt: new Date(Date.now() + 60 * 60 * 1000),
    durationMinutes: 45,
    ...overrides,
  });

  beforeEach(() => {
    sessionRepository = {
      create: vi.fn((session) => Promise.resolve(session)),
    };
    cacheService = {
      setState: vi.fn().mockResolvedValue(undefined),
    };
    prisma = {
      user: {
        findUnique: vi
          .fn()
          .mockResolvedValue({ id: 'student-1', isActive: true }),
      },
      examRoundParticipant: {
        findUnique: vi.fn().mockResolvedValue({
          roundId: 'round-1',
          studentId: 'student-1',
          round: validRound(),
        }),
      },
      testSession: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
    };
    configService = {
      get: vi.fn((key: string) => {
        if (key === 'cat.thetaInit') return -0.5;
        if (key === 'cat.priorVariance') return 1.0;
        return undefined;
      }),
    };
    sessionCleanupService = {
      cleanupIfExpired: vi.fn().mockResolvedValue({ isExpired: true }),
    };

    useCase = new StartSessionUseCase(
      sessionRepository,
      cacheService,
      prisma,
      configService,
      sessionCleanupService,
    );
  });

  it('tạo phiên mới và khởi tạo Redis cache với thetaInit và priorSD = sqrt(priorVariance)', async () => {
    configService.get.mockImplementation((key: string) => {
      if (key === 'cat.thetaInit') return -0.3;
      if (key === 'cat.priorVariance') return 1.44;
      return undefined;
    });

    const result = await useCase.execute('student-1', 'round-1');

    expect(result.sessionId).toBeTruthy();
    expect(result.expiresAt).toBeInstanceOf(Date);
    expect(sessionRepository.create).toHaveBeenCalledTimes(1);
    expect(cacheService.setState).toHaveBeenCalledWith(
      result.sessionId,
      expect.objectContaining({
        state: 'READY_FOR_NEXT',
        currentItemId: null,
        theta: -0.3,
        se: 1.2,
        lastSkillPicked: null,
        itemsAdministered: [],
      }),
    );
  });

  it('ném NotFoundException nếu không tìm thấy sinh viên', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    await expect(useCase.execute('missing', 'round-1')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('ném ForbiddenException nếu tài khoản bị khóa', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: 'student-1',
      isActive: false,
    });
    await expect(useCase.execute('student-1', 'round-1')).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('ném ForbiddenException NOT_IN_ROUND nếu sinh viên không thuộc kỳ thi', async () => {
    prisma.examRoundParticipant.findUnique.mockResolvedValue(null);
    await expect(useCase.execute('student-1', 'round-1')).rejects.toMatchObject(
      {
        response: { code: ErrorCode.NOT_IN_ROUND },
      },
    );
  });

  it('ném ConflictException ROUND_NOT_OPEN nếu kỳ thi chưa mở hoặc đã đóng', async () => {
    prisma.examRoundParticipant.findUnique.mockResolvedValue({
      round: validRound({ status: 'CLOSED' }),
    });
    await expect(useCase.execute('student-1', 'round-1')).rejects.toMatchObject(
      {
        response: { code: ErrorCode.ROUND_NOT_OPEN },
      },
    );
  });

  it('ném ConflictException ROUND_ALREADY_COMPLETED nếu đã hoàn thành kỳ thi', async () => {
    prisma.testSession.findFirst.mockResolvedValueOnce({ id: 'done-1' });
    await expect(useCase.execute('student-1', 'round-1')).rejects.toMatchObject(
      {
        response: { code: ErrorCode.ROUND_ALREADY_COMPLETED },
      },
    );
  });

  it('ném ConflictException SESSION_IN_PROGRESS nếu đang có phiên còn hạn', async () => {
    prisma.testSession.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: 'active-1',
        status: SessionStatus.IN_PROGRESS,
        responses: [],
      });
    sessionCleanupService.cleanupIfExpired.mockResolvedValue({
      isExpired: false,
    });

    await expect(useCase.execute('student-1', 'round-1')).rejects.toMatchObject(
      {
        response: {
          code: ErrorCode.SESSION_IN_PROGRESS,
          details: { sessionId: 'active-1' },
        },
      },
    );
  });
});
