import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ErrorCode, ItemStatus } from '@apt/shared-types';
import { SubmitResponseUseCase } from './submit-response.use-case';
import { CheckStoppingCriterionUseCase } from '../../../cat-engine/application/use-cases/check-stopping-criterion.use-case';
import { Skill } from '../../../item-bank/domain/enums/skill.enum';
import {
  SessionStatus,
  StoppingReason,
} from '../../domain/entities/test-session.entity';

const futureExpiry = () => new Date(Date.now() + 45 * 60 * 1000);

describe('SubmitResponseUseCase — seHistory cho Outlier Early Stop (DC-46)', () => {
  let useCase: SubmitResponseUseCase;
  let sessionRepository: any;
  let cacheService: any;
  let catEngineService: any;
  let itemRepository: any;
  let computeResultUseCase: any;
  let realCheckStopping: CheckStoppingCriterionUseCase;

  const buildSession = (
    seAfterValues: number[],
    expiresAt: Date = futureExpiry(),
    status: SessionStatus = SessionStatus.IN_PROGRESS,
  ) => ({
    id: 'session-1',
    status,
    isCompleted: () => status === SessionStatus.COMPLETED,
    expiresAt,
    responses: seAfterValues.map((seAfter, index) => ({
      id: `response-${index + 1}`,
      sessionId: 'session-1',
      itemId: `item-${index + 1}`,
      response: 'A',
      isCorrect: true,
      thetaAfter: 0.5,
      seAfter,
      responseTimeMs: null,
      answeredAt: new Date(2026, 11, 1, 9, index),
      irtB: 1.5,
    })),
  });

  beforeEach(() => {
    realCheckStopping = new CheckStoppingCriterionUseCase(
      new ConfigService({
        cat: {
          maxItems: 25,
          seThreshold: 0.45,
          outlierThetaMin: -2.5,
          outlierThetaMax: 1.5,
          outlierMinItems: 8,
          outlierSeDelta: 0.01,
        },
      }),
    );

    sessionRepository = {
      findById: vi.fn(),
      recordResponse: vi.fn().mockResolvedValue(undefined),
      abandon: vi.fn().mockResolvedValue(undefined),
    };
    cacheService = {
      getState: vi.fn().mockResolvedValue(null),
      setState: vi.fn().mockResolvedValue(undefined),
      deleteState: vi.fn().mockResolvedValue(undefined),
    };
    catEngineService = {
      computeEAP: vi.fn(),
      checkStoppingCriterion: vi.fn((params: any) =>
        realCheckStopping.execute(params),
      ),
    };
    itemRepository = {
      findById: vi.fn().mockResolvedValue({
        id: 'item-8',
        correctAnswer: 'A',
        irtB: 1.5,
        skill: Skill.VOCABULARY,
        status: ItemStatus.FINAL_APPROVED,
      }),
    };
    computeResultUseCase = {
      execute: vi.fn().mockResolvedValue(undefined),
    };

    useCase = new SubmitResponseUseCase(
      sessionRepository,
      cacheService,
      catEngineService,
      itemRepository,
      computeResultUseCase,
    );
  });

  it('truyền seHistory = [...responses.seAfter, estimate.standardError] vào checkStoppingCriterion', async () => {
    const seAfterValues = [0.9, 0.8, 0.7, 0.62, 0.58, 0.56, 0.54];
    sessionRepository.findById.mockResolvedValue(buildSession(seAfterValues));
    catEngineService.computeEAP.mockReturnValue({
      theta: 1.2,
      standardError: 0.52,
    });

    await useCase.execute({
      sessionId: 'session-1',
      itemId: 'item-8',
      response: 'A',
    });

    expect(catEngineService.checkStoppingCriterion).toHaveBeenCalledWith(
      expect.objectContaining({
        itemCount: 8,
        standardError: 0.52,
        currentTheta: 1.2,
        seHistory: [...seAfterValues, 0.52],
      }),
    );
    expect(
      catEngineService.checkStoppingCriterion.mock.calls[0][0].seHistory,
    ).toEqual([0.9, 0.8, 0.7, 0.62, 0.58, 0.56, 0.54, 0.52]);
  });

  it('câu 8, theta > 1.5 nhưng SE còn giảm (ΔSE >= 0.01): không dừng và không gọi computeResultUseCase', async () => {
    sessionRepository.findById.mockResolvedValue(
      buildSession([0.9, 0.8, 0.7, 0.64, 0.6, 0.58, 0.555]),
    );
    catEngineService.computeEAP.mockReturnValue({
      theta: 1.7,
      standardError: 0.52,
    });

    const result = await useCase.execute({
      sessionId: 'session-1',
      itemId: 'item-8',
      response: 'A',
    });

    // |0.52 - 0.555| = 0.035 >= 0.01 -> SE chưa hội tụ
    expect(result.shouldStop).toBe(false);
    expect(result.stoppingReason).toBeUndefined();
    expect(result.sessionStatus).toBe(SessionStatus.IN_PROGRESS);
    expect(computeResultUseCase.execute).not.toHaveBeenCalled();
  });

  it('câu 8, theta ở vùng biên và SE đi ngang 3 câu liên tiếp (ΔSE < 0.01): dừng ITEM_BANK_BOUNDARY và gọi computeResultUseCase', async () => {
    sessionRepository.findById.mockResolvedValue(
      buildSession([0.9, 0.8, 0.7, 0.64, 0.6, 0.522, 0.52]),
    );
    catEngineService.computeEAP.mockReturnValue({
      theta: 1.7,
      standardError: 0.519,
    });

    const result = await useCase.execute({
      sessionId: 'session-1',
      itemId: 'item-8',
      response: 'A',
    });

    // |0.519 - 0.52| = 0.001 < 0.01 và |0.52 - 0.522| = 0.002 < 0.01
    expect(result.shouldStop).toBe(true);
    expect(result.stoppingReason).toBe('ITEM_BANK_BOUNDARY');
    expect(result.sessionStatus).toBe(SessionStatus.COMPLETED);
    expect(computeResultUseCase.execute).toHaveBeenCalledWith(
      'session-1',
      1.7,
      0.519,
      'ITEM_BANK_BOUNDARY',
    );
    expect(cacheService.setState).not.toHaveBeenCalled();
    expect(cacheService.deleteState).toHaveBeenCalledWith('session-1');
  });

  it('cache miss: tái tạo itemsAdministered từ session.responses + itemId mới (không trùng) và lưu lastSkillPicked = item.skill', async () => {
    sessionRepository.findById.mockResolvedValue(buildSession([0.9, 0.8]));
    cacheService.getState.mockResolvedValue(null);
    catEngineService.computeEAP.mockReturnValue({
      theta: 0.4,
      standardError: 0.65,
    });
    itemRepository.findById.mockResolvedValue({
      id: 'item-3',
      correctAnswer: 'B',
      irtB: 0.4,
      skill: Skill.GRAMMAR,
      status: ItemStatus.FINAL_APPROVED,
    });

    const res = await useCase.execute({
      sessionId: 'session-1',
      itemId: 'item-3',
      response: 'B',
      responseTimeMs: 1200,
    });

    expect(res.isCorrect).toBe(true);
    expect(cacheService.setState).toHaveBeenCalledWith(
      'session-1',
      expect.objectContaining({
        state: 'READY_FOR_NEXT',
        currentItemId: null,
        theta: 0.4,
        se: 0.65,
        lastSkillPicked: Skill.GRAMMAR,
        itemsAdministered: ['item-1', 'item-2', 'item-3'],
      }),
    );

    // Nếu itemId đã có trong session.responses (kể cả khi cache miss) -> từ chối nộp trùng
    sessionRepository.recordResponse.mockClear();
    sessionRepository.findById.mockResolvedValue(buildSession([0.9, 0.8, 0.7]));
    await expect(
      useCase.execute({
        sessionId: 'session-1',
        itemId: 'item-3',
        response: 'B',
      }),
    ).rejects.toThrow('Câu hỏi này đã được nộp trong phiên thi');
    expect(sessionRepository.recordResponse).not.toHaveBeenCalled();
  });

  it('P0-4: từ chối nộp khi cacheState ở trạng thái READY_FOR_NEXT', async () => {
    sessionRepository.findById.mockResolvedValue(buildSession([0.9]));
    cacheService.getState.mockResolvedValue({
      state: 'READY_FOR_NEXT',
      currentItemId: null,
    });

    await expect(
      useCase.execute({
        sessionId: 'session-1',
        itemId: 'item-2',
        response: 'A',
      }),
    ).rejects.toThrow(BadRequestException);
    expect(sessionRepository.recordResponse).not.toHaveBeenCalled();
  });

  it('P0-4: từ chối nộp nếu câu hỏi chưa đạt trạng thái FINAL_APPROVED (ví dụ DRAFT)', async () => {
    sessionRepository.findById.mockResolvedValue(buildSession([0.9]));
    cacheService.getState.mockResolvedValue({
      state: 'WAITING_FOR_ANSWER',
      currentItemId: 'item-draft',
    });
    itemRepository.findById.mockResolvedValue({
      id: 'item-draft',
      correctAnswer: 'A',
      irtB: 0.2,
      skill: Skill.GRAMMAR,
      status: ItemStatus.DRAFT,
    });

    await expect(
      useCase.execute({
        sessionId: 'session-1',
        itemId: 'item-draft',
        response: 'A',
      }),
    ).rejects.toThrow(BadRequestException);
    expect(sessionRepository.recordResponse).not.toHaveBeenCalled();
  });

  it('báo lỗi khi phiên không tồn tại, câu hỏi không khớp WAITING_FOR_ANSWER, hoặc không tìm thấy câu hỏi', async () => {
    sessionRepository.findById.mockResolvedValue(null);
    await expect(
      useCase.execute({
        sessionId: 'missing',
        itemId: 'item-1',
        response: 'A',
      }),
    ).rejects.toThrow('Phiên thi không tồn tại hoặc đã kết thúc');

    sessionRepository.findById.mockResolvedValue(buildSession([0.9]));
    cacheService.getState.mockResolvedValue({
      state: 'WAITING_FOR_ANSWER',
      currentItemId: 'item-other',
    });
    const mismatchPromise = useCase.execute({
      sessionId: 'session-1',
      itemId: 'item-2',
      response: 'A',
    });
    await expect(mismatchPromise).rejects.toThrow(BadRequestException);
    await expect(mismatchPromise).rejects.toMatchObject({
      response: {
        code: ErrorCode.SESSION_ITEM_MISMATCH,
        message: 'Câu hỏi nộp không khớp với câu hỏi hiện tại',
      },
    });

    cacheService.getState.mockResolvedValue(null);
    itemRepository.findById.mockResolvedValue(null);
    await expect(
      useCase.execute({
        sessionId: 'session-1',
        itemId: 'missing-item',
        response: 'A',
      }),
    ).rejects.toThrow('Không tìm thấy câu hỏi tương ứng');
  });

  it('P0-3 (K5): TIMEOUT với 7 câu (< 8) -> gọi abandon, xóa Redis, KHÔNG tính LanguageProfile, trả ABANDONED', async () => {
    const expired = new Date(Date.now() - 5000);
    sessionRepository.findById.mockResolvedValue(
      buildSession([0.9, 0.85, 0.8, 0.75, 0.7, 0.65], expired),
    );
    catEngineService.computeEAP.mockReturnValue({
      theta: 0.3,
      standardError: 0.6,
    });
    itemRepository.findById.mockResolvedValue({
      id: 'item-7',
      correctAnswer: 'A',
      irtB: 0.3,
      skill: Skill.VOCABULARY,
      status: ItemStatus.FINAL_APPROVED,
    });

    const result = await useCase.execute({
      sessionId: 'session-1',
      itemId: 'item-7',
      response: 'A',
    });

    expect(sessionRepository.abandon).toHaveBeenCalledWith(
      'session-1',
      StoppingReason.TIMEOUT,
    );
    expect(cacheService.setState).not.toHaveBeenCalled();
    expect(cacheService.deleteState).toHaveBeenCalledWith('session-1');
    expect(computeResultUseCase.execute).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      shouldStop: true,
      stoppingReason: 'TIMEOUT',
      sessionStatus: SessionStatus.ABANDONED,
    });
  });

  it('P0-3 (K5): TIMEOUT với 8 câu (>= 8) -> gọi computeResultUseCase, xóa Redis, KHÔNG abandon, trả COMPLETED', async () => {
    const expired = new Date(Date.now() - 5000);
    sessionRepository.findById.mockResolvedValue(
      buildSession([0.9, 0.85, 0.8, 0.75, 0.7, 0.65, 0.6], expired),
    );
    catEngineService.computeEAP.mockReturnValue({
      theta: 0.4,
      standardError: 0.55,
    });

    const result = await useCase.execute({
      sessionId: 'session-1',
      itemId: 'item-8',
      response: 'A',
    });

    expect(computeResultUseCase.execute).toHaveBeenCalledWith(
      'session-1',
      0.4,
      0.55,
      StoppingReason.TIMEOUT,
    );
    expect(cacheService.deleteState).toHaveBeenCalledWith('session-1');
    expect(sessionRepository.abandon).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      shouldStop: true,
      stoppingReason: 'TIMEOUT',
      sessionStatus: SessionStatus.COMPLETED,
    });
  });

  it('P0-3 (K5): cấu hình cat.boundaryMinItems = 10 với 8 câu khi TIMEOUT -> vẫn ABANDONED (không hardcode 8)', async () => {
    const customConfig = new ConfigService({
      cat: {
        boundaryMinItems: 10,
      },
    });
    const useCaseWithCustomMin = new SubmitResponseUseCase(
      sessionRepository,
      cacheService,
      catEngineService,
      itemRepository,
      computeResultUseCase,
      customConfig,
    );
    const expired = new Date(Date.now() - 5000);
    sessionRepository.findById.mockResolvedValue(
      buildSession([0.9, 0.85, 0.8, 0.75, 0.7, 0.65, 0.6], expired),
    );
    catEngineService.computeEAP.mockReturnValue({
      theta: 0.4,
      standardError: 0.55,
    });

    const result = await useCaseWithCustomMin.execute({
      sessionId: 'session-1',
      itemId: 'item-8',
      response: 'A',
    });

    expect(sessionRepository.abandon).toHaveBeenCalledWith(
      'session-1',
      StoppingReason.TIMEOUT,
    );
    expect(computeResultUseCase.execute).not.toHaveBeenCalled();
    expect(result.sessionStatus).toBe(SessionStatus.ABANDONED);
  });

  it('từ chối nộp bài trên phiên ABANDONED (kể cả khi cacheState === null)', async () => {
    sessionRepository.findById.mockResolvedValue(
      buildSession([0.9], futureExpiry(), SessionStatus.ABANDONED),
    );
    cacheService.getState.mockResolvedValue(null);

    await expect(
      useCase.execute({
        sessionId: 'session-1',
        itemId: 'item-2',
        response: 'A',
      }),
    ).rejects.toThrow(
      new BadRequestException('Phiên thi không tồn tại hoặc đã kết thúc'),
    );
    expect(sessionRepository.recordResponse).not.toHaveBeenCalled();
    expect(computeResultUseCase.execute).not.toHaveBeenCalled();
  });

  it('từ chối nộp nếu item.status === undefined', async () => {
    sessionRepository.findById.mockResolvedValue(buildSession([0.9]));
    cacheService.getState.mockResolvedValue(null);
    itemRepository.findById.mockResolvedValue({
      id: 'item-no-status',
      correctAnswer: 'A',
      irtB: 0.2,
      skill: Skill.GRAMMAR,
      status: undefined,
    });

    await expect(
      useCase.execute({
        sessionId: 'session-1',
        itemId: 'item-no-status',
        response: 'A',
      }),
    ).rejects.toThrow(
      new BadRequestException('Câu hỏi không hợp lệ cho phiên thi'),
    );
    expect(sessionRepository.recordResponse).not.toHaveBeenCalled();
  });

  it('khi stoppingCheck dừng nhưng computeResultUseCase/abandon lỗi: khôi phục Redis READY_FOR_NEXT và rethrow', async () => {
    sessionRepository.findById.mockResolvedValue(
      buildSession([0.9, 0.8, 0.7, 0.64, 0.6, 0.522, 0.52]),
    );
    catEngineService.computeEAP.mockReturnValue({
      theta: 1.7,
      standardError: 0.519,
    });
    computeResultUseCase.execute.mockRejectedValueOnce(new Error('DB failure'));

    await expect(
      useCase.execute({
        sessionId: 'session-1',
        itemId: 'item-8',
        response: 'A',
      }),
    ).rejects.toThrow('DB failure');

    expect(cacheService.setState).toHaveBeenCalledWith(
      'session-1',
      expect.objectContaining({
        state: 'READY_FOR_NEXT',
        currentItemId: null,
        theta: 1.7,
        se: 0.519,
        lastSkillPicked: Skill.VOCABULARY,
      }),
    );
    expect(cacheService.deleteState).not.toHaveBeenCalled();
  });

  it('S-H2: khi có SessionCleanupService và phiên đã hết hạn -> ném 409 SESSION_EXPIRED trước khi chấm điểm/lưu DB', async () => {
    const expiredSession = buildSession(
      [0.9, 0.8],
      new Date(Date.now() - 120_000),
    );
    sessionRepository.findById.mockResolvedValue(expiredSession);
    const cleanupService = {
      cleanupIfExpired: vi.fn().mockResolvedValue({
        isExpired: true,
        status: SessionStatus.ABANDONED,
        stoppingReason: StoppingReason.TIMEOUT,
      }),
    };
    const useCaseWithCleanup = new SubmitResponseUseCase(
      sessionRepository,
      cacheService,
      catEngineService,
      itemRepository,
      computeResultUseCase,
      undefined,
      cleanupService as any,
    );

    const error = await useCaseWithCleanup
      .execute({
        sessionId: 'session-1',
        itemId: 'item-3',
        response: 'A',
      })
      .catch((e) => e);

    expect(error).toBeInstanceOf(ConflictException);
    expect(error.getResponse()).toMatchObject({
      code: ErrorCode.SESSION_EXPIRED,
      details: { sessionStatus: SessionStatus.ABANDONED },
    });
    expect(cacheService.getState).not.toHaveBeenCalled();
    expect(sessionRepository.recordResponse).not.toHaveBeenCalled();
  });
});
