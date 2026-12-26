import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GetActiveSessionUseCase } from './get-active-session.use-case';
import {
  SessionStatus,
  StoppingReason,
} from '../../domain/entities/test-session.entity';

describe('GetActiveSessionUseCase', () => {
  let useCase: GetActiveSessionUseCase;
  let prisma: any;
  let configService: any;
  let cacheService: any;
  let computeResultUseCase: any;

  beforeEach(() => {
    prisma = {
      testSession: {
        findFirst: vi.fn(),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
    };
    configService = {
      get: vi.fn((key: string) => {
        if (key === 'cat.sessionGraceSeconds') return 60;
        if (key === 'cat.boundaryMinItems') return 8;
        if (key === 'cat.maxItems') return 25;
        if (key === 'cat.thetaInit') return -0.5;
        if (key === 'cat.priorVariance') return 1.0;
        return undefined;
      }),
    };
    cacheService = {
      deleteState: vi.fn().mockResolvedValue(undefined),
    };
    computeResultUseCase = {
      execute: vi.fn().mockResolvedValue(undefined),
    };

    useCase = new GetActiveSessionUseCase(
      prisma,
      configService,
      cacheService,
      computeResultUseCase,
    );
  });

  it('trả về null nếu không có phiên IN_PROGRESS', async () => {
    prisma.testSession.findFirst.mockResolvedValue(null);
    await expect(useCase.execute('student-1')).resolves.toBeNull();
  });

  it('trả về ActiveSessionDto nếu phiên còn hạn', async () => {
    const startedAt = new Date(Date.now() - 5 * 60 * 1000);
    const expiresAt = new Date(Date.now() + 20 * 60 * 1000);
    prisma.testSession.findFirst.mockResolvedValue({
      id: 'sess-1',
      examRoundId: 'round-1',
      startedAt,
      expiresAt,
      responses: [{ id: 'r1' }, { id: 'r2' }],
    });

    const result = await useCase.execute('student-1');
    expect(result).toMatchObject({
      activeSessionId: 'sess-1',
      examRoundId: 'round-1',
      startedAt,
      itemCount: 2,
      maxItems: 25,
      expiresAt,
    });
    expect(result?.serverTime).toBeInstanceOf(Date);
  });

  it('quá hạn và < minItems -> chốt ABANDONED, xóa cache và trả null', async () => {
    prisma.testSession.findFirst.mockResolvedValue({
      id: 'sess-abandoned',
      examRoundId: 'round-1',
      startedAt: new Date(Date.now() - 60 * 60 * 1000),
      expiresAt: new Date(Date.now() - 120 * 1000),
      responses: [{ thetaAfter: -0.2, seAfter: 0.7 }],
    });

    const result = await useCase.execute('student-1');
    expect(result).toBeNull();
    expect(prisma.testSession.updateMany).toHaveBeenCalledWith({
      where: { id: 'sess-abandoned', status: SessionStatus.IN_PROGRESS },
      data: expect.objectContaining({
        status: SessionStatus.ABANDONED,
        stoppingReason: StoppingReason.TIMEOUT,
      }),
    });
    expect(cacheService.deleteState).toHaveBeenCalledWith('sess-abandoned');
    expect(computeResultUseCase.execute).not.toHaveBeenCalled();
  });

  it('khi updateMany count === 0 (race condition): không xóa cache và vẫn trả null', async () => {
    prisma.testSession.updateMany.mockResolvedValue({ count: 0 });
    prisma.testSession.findFirst.mockResolvedValue({
      id: 'sess-race',
      examRoundId: 'round-1',
      startedAt: new Date(Date.now() - 60 * 60 * 1000),
      expiresAt: new Date(Date.now() - 120 * 1000),
      responses: [{ thetaAfter: -0.2, seAfter: 0.7 }],
    });

    const result = await useCase.execute('student-1');
    expect(result).toBeNull();
    expect(cacheService.deleteState).not.toHaveBeenCalled();
  });

  it('quá hạn và >= minItems: dùng thetaAfter/seAfter cuối cùng và fallback thetaInit + priorSD (không dùng 0.35)', async () => {
    configService.get.mockImplementation((key: string) => {
      if (key === 'cat.sessionGraceSeconds') return 60;
      if (key === 'cat.boundaryMinItems') return 1;
      if (key === 'cat.maxItems') return 25;
      if (key === 'cat.thetaInit') return -0.4;
      if (key === 'cat.priorVariance') return 1.44;
      return undefined;
    });
    prisma.testSession.findFirst.mockResolvedValue({
      id: 'sess-timeout-complete',
      examRoundId: 'round-1',
      startedAt: new Date(Date.now() - 60 * 60 * 1000),
      expiresAt: new Date(Date.now() - 120 * 1000),
      responses: [{ thetaAfter: null, seAfter: null }],
    });

    const result = await useCase.execute('student-1');
    expect(result).toBeNull();
    expect(computeResultUseCase.execute).toHaveBeenCalledWith(
      'sess-timeout-complete',
      -0.4,
      1.2,
      StoppingReason.TIMEOUT,
    );
    expect(cacheService.deleteState).toHaveBeenCalledWith(
      'sess-timeout-complete',
    );
  });

  it('fallback mặc định thetaInit = -0.5 và priorSD = 1.0 khi ConfigService trả undefined', async () => {
    configService.get.mockImplementation((key: string) => {
      if (key === 'cat.boundaryMinItems') return 1;
      return undefined;
    });
    prisma.testSession.findFirst.mockResolvedValue({
      id: 'sess-default',
      examRoundId: 'round-1',
      startedAt: new Date(Date.now() - 60 * 60 * 1000),
      expiresAt: new Date(Date.now() - 120 * 1000),
      responses: [{}],
    });

    await useCase.execute('student-1');
    expect(computeResultUseCase.execute).toHaveBeenCalledWith(
      'sess-default',
      -0.5,
      1.0,
      StoppingReason.TIMEOUT,
    );
  });
});
