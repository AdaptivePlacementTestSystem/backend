import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ResumeSessionUseCase } from './resume-session.use-case';
import { NotFoundException } from '@nestjs/common';
import {
  SessionStatus,
  StoppingReason,
} from '../../domain/entities/test-session.entity';

import { SessionCleanupService } from '../services/session-cleanup.service';

describe('ResumeSessionUseCase', () => {
  let useCase: ResumeSessionUseCase;
  let sessionRepository: any;
  let cacheService: any;
  let prisma: any;
  let configService: any;
  let computeResultUseCase: any;
  let itemRepository: any;
  let sessionCleanupService: SessionCleanupService;

  beforeEach(() => {
    sessionRepository = {
      findById: vi.fn(),
    };
    cacheService = {
      getState: vi.fn(),
      setState: vi.fn(),
      deleteState: vi.fn(),
    };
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
    computeResultUseCase = {
      execute: vi.fn().mockResolvedValue(undefined),
    };
    itemRepository = {
      findById: vi.fn(),
    };

    sessionCleanupService = new SessionCleanupService(
      prisma,
      configService,
      cacheService,
      computeResultUseCase,
    );

    useCase = new ResumeSessionUseCase(
      sessionRepository,
      cacheService,
      sessionCleanupService,
      itemRepository,
      configService,
    );
  });

  it('quăng NotFoundException nếu không tìm thấy phiên', async () => {
    sessionRepository.findById.mockResolvedValue(null);
    await expect(useCase.execute('invalid-id')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('trả về câu hỏi hiện tại và trạng thái nếu phiên còn trong thời hạn', async () => {
    const expiresAt = new Date(Date.now() + 1000 * 60 * 20); // 20 mins later
    sessionRepository.findById.mockResolvedValue({
      id: 's-1',
      status: SessionStatus.IN_PROGRESS,
      expiresAt,
      responses: [{ itemId: 'item-1', thetaAfter: -0.2, seAfter: 0.45 }],
    });
    cacheService.getState.mockResolvedValue({
      state: 'WAITING_FOR_ANSWER',
      currentItemId: 'item-2',
      theta: -0.2,
      se: 0.45,
    });
    itemRepository.findById.mockResolvedValue({
      id: 'item-2',
      content: 'Question 2',
    });

    const result = await useCase.execute('s-1');
    expect(result.currentItem?.id).toBe('item-2');
    expect(result.state.state).toBe('WAITING_FOR_ANSWER');
    expect(result.isExpired).toBeUndefined();
  });

  it('xử lý Lazy Cleanup quy tắc K5: hết hạn và >= 8 câu -> COMPLETED với TIMEOUT', async () => {
    const expiresAt = new Date(Date.now() - 1000 * 120); // expired 2 mins ago
    const responses = Array.from({ length: 9 }, (_, i) => ({
      itemId: `item-${i + 1}`,
      thetaAfter: 0.1,
      seAfter: 0.32,
    }));

    sessionRepository.findById.mockResolvedValue({
      id: 's-expired-completed',
      status: SessionStatus.IN_PROGRESS,
      expiresAt,
      responses,
    });

    const result = await useCase.execute('s-expired-completed');
    expect(computeResultUseCase.execute).toHaveBeenCalledWith(
      's-expired-completed',
      0.1,
      0.32,
      StoppingReason.TIMEOUT,
    );
    expect(cacheService.deleteState).toHaveBeenCalledWith(
      's-expired-completed',
    );
    expect(result.isExpired).toBe(true);
    expect(result.state.state).toBe('COMPLETED');
    expect(result.state.stoppingReason).toBe(StoppingReason.TIMEOUT);
  });

  it('xử lý Lazy Cleanup quy tắc K5: hết hạn và < 8 câu -> ABANDONED với TIMEOUT', async () => {
    const expiresAt = new Date(Date.now() - 1000 * 120); // expired 2 mins ago
    const responses = Array.from({ length: 4 }, (_, i) => ({
      itemId: `item-${i + 1}`,
      thetaAfter: -0.5,
      seAfter: 0.6,
    }));

    sessionRepository.findById.mockResolvedValue({
      id: 's-expired-abandoned',
      status: SessionStatus.IN_PROGRESS,
      expiresAt,
      responses,
    });

    const result = await useCase.execute('s-expired-abandoned');
    expect(prisma.testSession.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 's-expired-abandoned',
          status: SessionStatus.IN_PROGRESS,
        },
        data: expect.objectContaining({
          status: SessionStatus.ABANDONED,
          stoppingReason: StoppingReason.TIMEOUT,
        }),
      }),
    );
    expect(cacheService.deleteState).toHaveBeenCalledWith(
      's-expired-abandoned',
    );
    expect(result.isExpired).toBe(true);
    expect(result.state.state).toBe('ABANDONED');
  });

  it('cache miss với responses có sẵn skill trên SessionResponseEntity: khôi phục theta, se, lastSkillPicked, itemsAdministered O(1)', async () => {
    const expiresAt = new Date(Date.now() + 1000 * 60 * 20);
    sessionRepository.findById.mockResolvedValue({
      id: 's-miss-skill',
      examRoundId: 'round-1',
      status: SessionStatus.IN_PROGRESS,
      expiresAt,
      responses: [
        {
          itemId: 'item-1',
          thetaAfter: -0.2,
          seAfter: 0.72,
          skill: 'VOCABULARY',
        },
        { itemId: 'item-2', thetaAfter: 0.15, seAfter: 0.58, skill: 'GRAMMAR' },
      ],
    });
    cacheService.getState.mockResolvedValue(null);

    const result = await useCase.execute('s-miss-skill');

    expect(itemRepository.findById).not.toHaveBeenCalled();
    expect(cacheService.setState).toHaveBeenCalledWith(
      's-miss-skill',
      expect.objectContaining({
        state: 'READY_FOR_NEXT',
        currentItemId: null,
        theta: 0.15,
        se: 0.58,
        lastSkillPicked: 'GRAMMAR',
        itemsAdministered: ['item-1', 'item-2'],
      }),
    );
    expect(result.state.lastSkillPicked).toBe('GRAMMAR');
    expect(result.currentItem).toBeNull();
  });

  it('cache miss với response thiếu skill: fallback itemRepository.findById để khôi phục lastSkillPicked', async () => {
    const expiresAt = new Date(Date.now() + 1000 * 60 * 20);
    sessionRepository.findById.mockResolvedValue({
      id: 's-miss-fallback',
      examRoundId: 'round-1',
      status: SessionStatus.IN_PROGRESS,
      expiresAt,
      responses: [{ itemId: 'item-1', thetaAfter: -0.1, seAfter: 0.65 }],
    });
    cacheService.getState.mockResolvedValue(null);
    itemRepository.findById.mockResolvedValue({
      id: 'item-1',
      skill: 'VOCABULARY',
    });

    const result = await useCase.execute('s-miss-fallback');

    expect(itemRepository.findById).toHaveBeenCalledWith('item-1');
    expect(result.state.lastSkillPicked).toBe('VOCABULARY');
    expect(result.state.theta).toBe(-0.1);
    expect(result.state.se).toBe(0.65);
  });

  it('cache miss khi chưa có response nào: khôi phục thetaInit và priorSD = sqrt(priorVariance) từ ConfigService', async () => {
    const expiresAt = new Date(Date.now() + 1000 * 60 * 20);
    configService.get.mockImplementation((key: string) => {
      if (key === 'cat.sessionGraceSeconds') return 60;
      if (key === 'cat.boundaryMinItems') return 8;
      if (key === 'cat.thetaInit') return -0.25;
      if (key === 'cat.priorVariance') return 1.44;
      return undefined;
    });
    sessionRepository.findById.mockResolvedValue({
      id: 's-miss-empty',
      examRoundId: 'round-1',
      status: SessionStatus.IN_PROGRESS,
      expiresAt,
      responses: [],
    });
    cacheService.getState.mockResolvedValue(null);

    const result = await useCase.execute('s-miss-empty');

    expect(result.state.theta).toBe(-0.25);
    expect(result.state.se).toBeCloseTo(1.2, 6);
    expect(result.state.lastSkillPicked).toBeNull();
    expect(result.state.itemsAdministered).toEqual([]);
  });

  it('trả về isExpired: true nếu phiên đã COMPLETED/ABANDONED từ trước', async () => {
    sessionRepository.findById.mockResolvedValue({
      id: 's-done',
      status: SessionStatus.COMPLETED,
      stoppingReason: StoppingReason.SE_THRESHOLD,
      expiresAt: new Date(Date.now() + 10000),
      responses: [],
    });

    const result = await useCase.execute('s-done');
    expect(result.isExpired).toBe(true);
    expect(result.state).toEqual({
      state: SessionStatus.COMPLETED,
      stoppingReason: StoppingReason.SE_THRESHOLD,
    });
  });
});
