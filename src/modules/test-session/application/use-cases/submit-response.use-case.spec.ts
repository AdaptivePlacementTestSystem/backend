import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ConfigService } from '@nestjs/config';
import { SubmitResponseUseCase } from './submit-response.use-case';
import { CheckStoppingCriterionUseCase } from '../../../cat-engine/application/use-cases/check-stopping-criterion.use-case';
import { Skill } from '../../../item-bank/domain/enums/skill.enum';

const futureExpiry = () => new Date(Date.now() + 45 * 60 * 1000);

describe('SubmitResponseUseCase — seHistory cho Outlier Early Stop (DC-46)', () => {
  let useCase: SubmitResponseUseCase;
  let sessionRepository: any;
  let cacheService: any;
  let catEngineService: any;
  let itemRepository: any;
  let computeResultUseCase: any;
  let realCheckStopping: CheckStoppingCriterionUseCase;

  const buildSession = (seAfterValues: number[]) => ({
    id: 'session-1',
    isCompleted: () => false,
    expiresAt: futureExpiry(),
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
    };
    cacheService = {
      getState: vi.fn().mockResolvedValue(null),
      setState: vi.fn().mockResolvedValue(undefined),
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
    expect(computeResultUseCase.execute).toHaveBeenCalledWith(
      'session-1',
      1.7,
      0.519,
      'ITEM_BANK_BOUNDARY',
    );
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

    // Nếu itemId đã có trong session.responses thì không thêm trùng
    sessionRepository.findById.mockResolvedValue(buildSession([0.9, 0.8, 0.7]));
    await useCase.execute({
      sessionId: 'session-1',
      itemId: 'item-3',
      response: 'B',
    });
    expect(cacheService.setState).toHaveBeenLastCalledWith(
      'session-1',
      expect.objectContaining({
        itemsAdministered: ['item-1', 'item-2', 'item-3'],
      }),
    );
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
    await expect(
      useCase.execute({
        sessionId: 'session-1',
        itemId: 'item-2',
        response: 'A',
      }),
    ).rejects.toThrow('Câu hỏi nộp không khớp với câu hỏi hiện tại');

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
});
