import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SessionCleanupService } from './session-cleanup.service';
import {
  SessionStatus,
  StoppingReason,
} from '../../domain/entities/test-session.entity';

describe('SessionCleanupService', () => {
  let service: SessionCleanupService;
  let prisma: any;
  let configService: any;
  let cacheService: any;
  let computeResultUseCase: any;

  beforeEach(() => {
    prisma = {
      testSession: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        findUnique: vi.fn(),
      },
    };
    configService = {
      get: vi.fn((key: string) => {
        if (key === 'cat.sessionGraceSeconds') return 60;
        if (key === 'cat.boundaryMinItems') return 8;
        return undefined;
      }),
    };
    cacheService = {
      deleteState: vi.fn().mockResolvedValue(undefined),
    };
    computeResultUseCase = {
      execute: vi.fn().mockResolvedValue(undefined),
    };

    service = new SessionCleanupService(
      prisma,
      configService,
      cacheService,
      computeResultUseCase,
    );
  });

  it('trả về isExpired: false nếu phiên không phải IN_PROGRESS', async () => {
    const res = await service.cleanupIfExpired({
      id: 'session-1',
      status: SessionStatus.COMPLETED,
      expiresAt: new Date(Date.now() - 100000),
      responses: [],
    });

    expect(res.isExpired).toBe(false);
    expect(computeResultUseCase.execute).not.toHaveBeenCalled();
    expect(prisma.testSession.updateMany).not.toHaveBeenCalled();
  });

  it('trả về isExpired: false nếu phiên IN_PROGRESS và còn trong thời hạn', async () => {
    const res = await service.cleanupIfExpired({
      id: 'session-1',
      status: SessionStatus.IN_PROGRESS,
      expiresAt: new Date(Date.now() + 1000 * 60 * 20), // còn 20 phút
      responses: [],
    });

    expect(res.isExpired).toBe(false);
    expect(computeResultUseCase.execute).not.toHaveBeenCalled();
  });

  it('khi quá hạn và đã làm >= 8 câu (đủ boundaryMinItems): tính kết quả COMPLETED với TIMEOUT', async () => {
    const responses = Array.from({ length: 9 }, () => ({
      thetaAfter: 0.25,
      seAfter: 0.33,
    }));

    const res = await service.cleanupIfExpired({
      id: 'session-1',
      status: SessionStatus.IN_PROGRESS,
      expiresAt: new Date(Date.now() - 1000 * 120), // quá hạn 2 phút (đã vượt grace 60s)
      responses,
    });

    expect(res.isExpired).toBe(true);
    expect(res.status).toBe(SessionStatus.COMPLETED);
    expect(res.stoppingReason).toBe(StoppingReason.TIMEOUT);
    expect(computeResultUseCase.execute).toHaveBeenCalledWith(
      'session-1',
      0.25,
      0.33,
      StoppingReason.TIMEOUT,
    );
    expect(cacheService.deleteState).toHaveBeenCalledWith('session-1');
  });

  it('khi quá hạn và đã làm < 8 câu: cập nhật ABANDONED với TIMEOUT và xóa cache', async () => {
    const responses = Array.from({ length: 3 }, () => ({
      thetaAfter: -0.1,
      seAfter: 0.65,
    }));

    const res = await service.cleanupIfExpired({
      id: 'session-2',
      status: SessionStatus.IN_PROGRESS,
      expiresAt: new Date(Date.now() - 1000 * 120),
      responses,
    });

    expect(res.isExpired).toBe(true);
    expect(res.status).toBe(SessionStatus.ABANDONED);
    expect(res.stoppingReason).toBe(StoppingReason.TIMEOUT);
    expect(prisma.testSession.updateMany).toHaveBeenCalledWith({
      where: { id: 'session-2', status: SessionStatus.IN_PROGRESS },
      data: expect.objectContaining({
        status: SessionStatus.ABANDONED,
        stoppingReason: StoppingReason.TIMEOUT,
      }),
    });
    expect(computeResultUseCase.execute).not.toHaveBeenCalled();
    expect(cacheService.deleteState).toHaveBeenCalledWith('session-2');
  });

  it('khi updateMany count === 0 (race condition): đọc lại trạng thái DB và không xóa cache', async () => {
    prisma.testSession.updateMany.mockResolvedValue({ count: 0 });
    prisma.testSession.findUnique.mockResolvedValue({
      status: SessionStatus.COMPLETED,
      stoppingReason: StoppingReason.SE_THRESHOLD,
    });

    const res = await service.cleanupIfExpired({
      id: 'session-race',
      status: SessionStatus.IN_PROGRESS,
      expiresAt: new Date(Date.now() - 1000 * 120),
      responses: [{ thetaAfter: -0.1, seAfter: 0.65 }],
    });

    expect(res).toEqual({
      isExpired: true,
      status: SessionStatus.COMPLETED,
      stoppingReason: StoppingReason.SE_THRESHOLD,
    });
    expect(cacheService.deleteState).not.toHaveBeenCalled();
  });

  it('ignoreGracePeriod: true chốt ngay tại thời điểm hết giờ dù chưa qua grace 60s (Issue #22)', async () => {
    const responses = Array.from({ length: 8 }, () => ({
      thetaAfter: 0.3,
      seAfter: 0.31,
    }));

    const res = await service.cleanupIfExpired(
      {
        id: 'session-3',
        status: SessionStatus.IN_PROGRESS,
        expiresAt: new Date(Date.now() - 1000), // vừa hết giờ
        responses,
      },
      { ignoreGracePeriod: true },
    );

    expect(res.isExpired).toBe(true);
    expect(res.status).toBe(SessionStatus.COMPLETED);
    expect(res.stoppingReason).toBe(StoppingReason.TIMEOUT);
    expect(computeResultUseCase.execute).toHaveBeenCalledWith(
      'session-3',
      0.3,
      0.31,
      StoppingReason.TIMEOUT,
    );
  });

  it('không truyền ignoreGracePeriod vẫn giữ grace 60s như hành vi cũ', async () => {
    const res = await service.cleanupIfExpired({
      id: 'session-4',
      status: SessionStatus.IN_PROGRESS,
      expiresAt: new Date(Date.now() - 30 * 1000), // mới quá hạn 30s < grace 60s
      responses: [{ thetaAfter: 0.1, seAfter: 0.4 }],
    });

    expect(res.isExpired).toBe(false);
    expect(computeResultUseCase.execute).not.toHaveBeenCalled();
    expect(prisma.testSession.updateMany).not.toHaveBeenCalled();
  });

  it('fallback thetaInit và priorSD = sqrt(priorVariance) khi lastResponse thiếu thetaAfter/seAfter (không dùng 0.35)', async () => {
    configService.get.mockImplementation((key: string) => {
      if (key === 'cat.sessionGraceSeconds') return 60;
      if (key === 'cat.boundaryMinItems') return 1;
      if (key === 'cat.thetaInit') return -0.4;
      if (key === 'cat.priorVariance') return 1.44;
      return undefined;
    });

    const res = await service.cleanupIfExpired({
      id: 'session-fallback',
      status: SessionStatus.IN_PROGRESS,
      expiresAt: new Date(Date.now() - 120 * 1000),
      responses: [{ thetaAfter: null, seAfter: null }],
    });

    expect(res.isExpired).toBe(true);
    expect(computeResultUseCase.execute).toHaveBeenCalledWith(
      'session-fallback',
      -0.4,
      1.2,
      StoppingReason.TIMEOUT,
    );
  });

  it('fallback mặc định thetaInit = -0.5 và priorSD = 1.0 khi ConfigService trả về undefined', async () => {
    configService.get.mockImplementation((key: string) => {
      if (key === 'cat.boundaryMinItems') return 1;
      return undefined;
    });

    await service.cleanupIfExpired({
      id: 'session-default-fallback',
      status: SessionStatus.IN_PROGRESS,
      expiresAt: new Date(Date.now() - 120 * 1000),
      responses: [{}],
    });

    expect(computeResultUseCase.execute).toHaveBeenCalledWith(
      'session-default-fallback',
      -0.5,
      1.0,
      StoppingReason.TIMEOUT,
    );
  });
});
