import { describe, it, expect, beforeEach } from 'vitest';
import { ConfigService } from '@nestjs/config';
import { CatEngineService } from './cat-engine.service';
import { PickNextSkillUseCase } from '../use-cases/pick-next-skill.use-case';
import { SelectNextItemUseCase } from '../use-cases/select-next-item.use-case';
import { ComputeEapUseCase } from '../use-cases/compute-eap.use-case';
import { CheckStoppingCriterionUseCase } from '../use-cases/check-stopping-criterion.use-case';
import { Skill } from '../../../item-bank/domain/enums/skill.enum';

const futureExpiry = () => new Date(Date.now() + 45 * 60 * 1000);

describe('CatEngineService & EAP Algorithm', () => {
  let catEngineService: CatEngineService;
  let configService: ConfigService;

  beforeEach(() => {
    configService = new ConfigService({
      cat: {
        thetaInit: -0.5,
        priorMean: 0.0,
        priorVariance: 1.0,
        quadraturePoints: 41,
        maxItems: 25,
        seThreshold: 0.45,
        outlierThetaMin: -2.5,
        outlierThetaMax: 1.5,
        outlierMinItems: 8,
        outlierSeDelta: 0.01,
        boundaryBMin: -2.5,
        boundaryBMax: 1.5,
        boundaryMinItems: 8,
        timeoutMinutes: 45,
        topNItems: 5,
      },
    });

    const pickNextSkillUseCase = new PickNextSkillUseCase();
    const selectNextItemUseCase = new SelectNextItemUseCase();
    const computeEapUseCase = new ComputeEapUseCase(configService);
    const checkStoppingCriterionUseCase = new CheckStoppingCriterionUseCase(
      configService,
    );

    catEngineService = new CatEngineService(
      pickNextSkillUseCase,
      selectNextItemUseCase,
      computeEapUseCase,
      checkStoppingCriterionUseCase,
    );
  });

  describe('pickNextSkill (Round-robin)', () => {
    it('chọn xen kẽ giữa VOCABULARY và GRAMMAR', () => {
      expect(catEngineService.pickNextSkill(Skill.VOCABULARY)).toBe(
        Skill.GRAMMAR,
      );
      expect(catEngineService.pickNextSkill(Skill.GRAMMAR)).toBe(
        Skill.VOCABULARY,
      );
    });

    it('chọn một trong hai skill khi chưa có skill nào trước đó (câu đầu tiên)', () => {
      const first = catEngineService.pickNextSkill(null);
      expect([Skill.VOCABULARY, Skill.GRAMMAR]).toContain(first);
    });
  });

  describe('computeEAP (3 test case bắt buộc SRS Mục 4.3)', () => {
    it('1. Toàn đúng: theta phải tăng dương rõ rệt', () => {
      const responses = [
        { irtB: -0.5, isCorrect: true },
        { irtB: 0.0, isCorrect: true },
        { irtB: 0.5, isCorrect: true },
        { irtB: 1.0, isCorrect: true },
      ];
      const estimate = catEngineService.computeEAP(responses);
      expect(estimate.theta).toBeGreaterThan(0.5);
      expect(estimate.standardError).toBeLessThan(1.0);
    });

    it('2. Toàn sai: theta phải giảm âm rõ rệt', () => {
      const responses = [
        { irtB: 0.5, isCorrect: false },
        { irtB: 0.0, isCorrect: false },
        { irtB: -0.5, isCorrect: false },
        { irtB: -1.0, isCorrect: false },
      ];
      const estimate = catEngineService.computeEAP(responses);
      expect(estimate.theta).toBeLessThan(-0.5);
      expect(estimate.standardError).toBeLessThan(1.0);
    });

    it('3. Xen kẽ đúng sai quanh b = 0: theta dao động quanh 0', () => {
      const responses = [
        { irtB: 0.0, isCorrect: true },
        { irtB: 0.0, isCorrect: false },
        { irtB: 0.0, isCorrect: true },
        { irtB: 0.0, isCorrect: false },
      ];
      const estimate = catEngineService.computeEAP(responses);
      expect(Math.abs(estimate.theta)).toBeLessThan(0.3);
    });
  });

  describe('checkStoppingCriterion (SRS Mục 4.5, DC-46)', () => {
    it('ưu tiên 1: dừng SE_THRESHOLD khi SE < 0.45, kể cả khi theta ở biên và đã đủ 25 câu', () => {
      const result = catEngineService.checkStoppingCriterion({
        itemCount: 25,
        standardError: 0.44,
        currentTheta: 2.0,
        expiresAt: futureExpiry(),
        seHistory: [0.6, 0.5, 0.44],
      });
      expect(result.shouldStop).toBe(true);
      expect(result.reason).toBe('SE_THRESHOLD');
    });

    it('ưu tiên 3: dừng MAX_ITEMS_REACHED khi đủ 25 câu nhưng SE >= 0.45 và theta trong vùng Item Bank', () => {
      const result = catEngineService.checkStoppingCriterion({
        itemCount: 25,
        standardError: 0.5,
        currentTheta: 0.0,
        expiresAt: futureExpiry(),
      });
      expect(result.shouldStop).toBe(true);
      expect(result.reason).toBe('MAX_ITEMS_REACHED');
    });

    it('ưu tiên 4: dừng TIMEOUT khi đã quá expiresAt', () => {
      const result = catEngineService.checkStoppingCriterion({
        itemCount: 5,
        standardError: 0.5,
        currentTheta: 0.0,
        expiresAt: new Date(Date.now() - 1000),
      });
      expect(result.shouldStop).toBe(true);
      expect(result.reason).toBe('TIMEOUT');
    });

    it('ưu tiên 2: dừng ITEM_BANK_BOUNDARY khi theta > 1.5 hoặc < -2.5, đủ >= 8 câu VÀ ΔSE < 0.01 trong 3 câu liên tiếp', () => {
      const resultHigh = catEngineService.checkStoppingCriterion({
        itemCount: 8,
        standardError: 0.62,
        currentTheta: 1.6,
        expiresAt: futureExpiry(),
        seHistory: [0.63, 0.625, 0.62],
      });
      expect(resultHigh.shouldStop).toBe(true);
      expect(resultHigh.reason).toBe('ITEM_BANK_BOUNDARY');

      const resultLow = catEngineService.checkStoppingCriterion({
        itemCount: 8,
        standardError: 0.62,
        currentTheta: -2.6,
        expiresAt: futureExpiry(),
        seHistory: [0.63, 0.625, 0.62],
      });
      expect(resultLow.shouldStop).toBe(true);
      expect(resultLow.reason).toBe('ITEM_BANK_BOUNDARY');
    });

    it('không dừng khi theta ở biên, ΔSE < 0.01 nhưng chưa đủ 8 câu', () => {
      const result = catEngineService.checkStoppingCriterion({
        itemCount: 7,
        standardError: 0.62,
        currentTheta: 1.6,
        expiresAt: futureExpiry(),
        seHistory: [0.63, 0.625, 0.62],
      });
      expect(result.shouldStop).toBe(false);
    });

    it('không dừng khi theta ở biên, đủ 8 câu nhưng thiếu seHistory hoặc seHistory < 3 phần tử', () => {
      const noHistory = catEngineService.checkStoppingCriterion({
        itemCount: 8,
        standardError: 0.62,
        currentTheta: 1.6,
        expiresAt: futureExpiry(),
      });
      expect(noHistory.shouldStop).toBe(false);

      const tooShort = catEngineService.checkStoppingCriterion({
        itemCount: 8,
        standardError: 0.62,
        currentTheta: 1.6,
        expiresAt: futureExpiry(),
        seHistory: [0.62, 0.61],
      });
      expect(tooShort.shouldStop).toBe(false);
    });

    it('không dừng khi theta ở biên, đủ 8 câu nhưng SE còn đang giảm (ΔSE >= 0.01)', () => {
      // dSE1 >= 0.01 (|0.60 - 0.625| = 0.025), dSE2 < 0.01 (|0.625 - 0.63| = 0.005)
      const droppingRecently = catEngineService.checkStoppingCriterion({
        itemCount: 8,
        standardError: 0.6,
        currentTheta: 1.6,
        expiresAt: futureExpiry(),
        seHistory: [0.63, 0.625, 0.6],
      });
      expect(droppingRecently.shouldStop).toBe(false);

      // dSE1 < 0.01 (|0.615 - 0.62| = 0.005), dSE2 >= 0.01 (|0.62 - 0.65| = 0.03)
      const droppingEarlier = catEngineService.checkStoppingCriterion({
        itemCount: 8,
        standardError: 0.615,
        currentTheta: 1.6,
        expiresAt: futureExpiry(),
        seHistory: [0.65, 0.62, 0.615],
      });
      expect(droppingEarlier.shouldStop).toBe(false);

      // đúng mốc 0.01 (không thỏa ΔSE < 0.01)
      const exactlyAtThreshold = catEngineService.checkStoppingCriterion({
        itemCount: 8,
        standardError: 0.52,
        currentTheta: 1.6,
        expiresAt: futureExpiry(),
        seHistory: [0.5, 0.51, 0.52],
      });
      expect(exactlyAtThreshold.shouldStop).toBe(false);
    });

    it('không dừng khi SE >= 0.45 và chưa đủ 25 câu, theta trong vùng Item Bank', () => {
      const result = catEngineService.checkStoppingCriterion({
        itemCount: 5,
        standardError: 0.45,
        currentTheta: 0.0,
        expiresAt: futureExpiry(),
      });
      expect(result.shouldStop).toBe(false);
      expect(result.reason).toBeUndefined();
    });

    it('biên Outlier Early Stop (-2.5 và +1.5): tại đúng ngưỡng chưa dừng sớm dù ΔSE < 0.01, vượt ngưỡng ở câu thứ 8 mới dừng', () => {
      const flatSe = [0.63, 0.625, 0.62];

      const exactMin = catEngineService.checkStoppingCriterion({
        itemCount: 8,
        standardError: 0.62,
        currentTheta: -2.5,
        expiresAt: futureExpiry(),
        seHistory: flatSe,
      });
      expect(exactMin.shouldStop).toBe(false);

      const exactMax = catEngineService.checkStoppingCriterion({
        itemCount: 8,
        standardError: 0.62,
        currentTheta: 1.5,
        expiresAt: futureExpiry(),
        seHistory: flatSe,
      });
      expect(exactMax.shouldStop).toBe(false);

      const justBelowMin = catEngineService.checkStoppingCriterion({
        itemCount: 8,
        standardError: 0.62,
        currentTheta: -2.51,
        expiresAt: futureExpiry(),
        seHistory: flatSe,
      });
      expect(justBelowMin.shouldStop).toBe(true);
      expect(justBelowMin.reason).toBe('ITEM_BANK_BOUNDARY');
    });

    it('chuỗi thực tế: toàn đúng ở biên b = 1.5, SE đi ngang 3 câu liên tiếp sau >= 8 câu thì kích hoạt ITEM_BANK_BOUNDARY', () => {
      const responses: Array<{ irtB: number; isCorrect: boolean }> = [];
      const seHistory: number[] = [];
      let stoppedAtItem = 0;

      for (let i = 1; i <= 20; i++) {
        responses.push({ irtB: 1.5, isCorrect: true });
        const estimate = catEngineService.computeEAP(responses);
        seHistory.push(estimate.standardError);

        const stop = catEngineService.checkStoppingCriterion({
          itemCount: responses.length,
          standardError: estimate.standardError,
          currentTheta: estimate.theta,
          expiresAt: futureExpiry(),
          seHistory,
        });

        if (stop.shouldStop) {
          stoppedAtItem = i;
          expect(stop.reason).toBe('ITEM_BANK_BOUNDARY');
          break;
        }
      }

      // Sau 19 câu ΔSE vẫn >= 0.01 nên chưa dừng; câu 20 SE đi ngang (< 0.01) mới dừng.
      expect(stoppedAtItem).toBe(20);
      const finalSe = seHistory[seHistory.length - 1];
      // SE vẫn > 0.45 -> không thể dừng vì SE_THRESHOLD
      expect(finalSe).toBeGreaterThan(0.45);
      const dSE1 = Math.abs(
        seHistory[seHistory.length - 1] - seHistory[seHistory.length - 2],
      );
      const dSE2 = Math.abs(
        seHistory[seHistory.length - 2] - seHistory[seHistory.length - 3],
      );
      expect(dSE1).toBeLessThan(0.01);
      expect(dSE2).toBeLessThan(0.01);
    });
  });

  describe('checkStoppingCriterion — fallback mặc định khi không có cấu hình', () => {
    let fallbackUseCase: CheckStoppingCriterionUseCase;

    beforeEach(() => {
      fallbackUseCase = new CheckStoppingCriterionUseCase(
        new ConfigService({}),
      );
    });

    it('mặc định seThreshold = 0.45 (DC-46): SE 0.44 dừng, SE 0.45 chưa dừng', () => {
      const below = fallbackUseCase.execute({
        itemCount: 10,
        standardError: 0.44,
        currentTheta: 0.0,
        expiresAt: futureExpiry(),
      });
      expect(below.shouldStop).toBe(true);
      expect(below.reason).toBe('SE_THRESHOLD');

      const atThreshold = fallbackUseCase.execute({
        itemCount: 10,
        standardError: 0.45,
        currentTheta: 0.0,
        expiresAt: futureExpiry(),
      });
      expect(atThreshold.shouldStop).toBe(false);
    });

    it('mặc định outlierSeDelta = 0.01: ΔSE 0.02 chưa dừng, ΔSE 0.005 mới dừng', () => {
      const notConverged = fallbackUseCase.execute({
        itemCount: 8,
        standardError: 0.64,
        currentTheta: 1.6,
        expiresAt: futureExpiry(),
        seHistory: [0.6, 0.62, 0.64],
      });
      expect(notConverged.shouldStop).toBe(false);

      const converged = fallbackUseCase.execute({
        itemCount: 8,
        standardError: 0.609,
        currentTheta: 1.6,
        expiresAt: futureExpiry(),
        seHistory: [0.6, 0.605, 0.609],
      });
      expect(converged.shouldStop).toBe(true);
      expect(converged.reason).toBe('ITEM_BANK_BOUNDARY');
    });
  });

  describe('Biên irt_b (CAT_ITEM_B_MIN/MAX = -4/+4 vs CAT_OUTLIER_THETA_MIN/MAX = -2.5/+1.5)', () => {
    it('computeEAP xử lý ổn định câu hỏi tại hai biên độ khó irt_b = -4.0 và +4.0 mà không sinh NaN', () => {
      const lowBoundary = catEngineService.computeEAP([
        { irtB: -4.0, isCorrect: false },
        { irtB: -4.0, isCorrect: true },
      ]);
      expect(Number.isFinite(lowBoundary.theta)).toBe(true);
      expect(Number.isFinite(lowBoundary.standardError)).toBe(true);
      expect(lowBoundary.theta).toBeGreaterThanOrEqual(-4.0);
      expect(lowBoundary.theta).toBeLessThanOrEqual(4.0);

      const highBoundary = catEngineService.computeEAP([
        { irtB: 4.0, isCorrect: true },
        { irtB: 4.0, isCorrect: true },
      ]);
      expect(Number.isFinite(highBoundary.theta)).toBe(true);
      expect(highBoundary.theta).toBeGreaterThan(0);
      expect(highBoundary.theta).toBeLessThanOrEqual(4.0);
    });

    it('trả lời đúng toàn bộ câu ở ngưỡng b = 2.0: theta > +1.5 nhưng SE còn giảm nên chưa dừng sớm', () => {
      const extremeCorrect = Array.from({ length: 12 }, () => ({
        irtB: 2.0,
        isCorrect: true,
      }));
      const seHistory: number[] = [];
      for (let i = 1; i <= extremeCorrect.length; i++) {
        seHistory.push(
          catEngineService.computeEAP(extremeCorrect.slice(0, i)).standardError,
        );
      }
      const est = catEngineService.computeEAP(extremeCorrect);
      const stop = catEngineService.checkStoppingCriterion({
        itemCount: extremeCorrect.length,
        standardError: est.standardError,
        currentTheta: est.theta,
        expiresAt: futureExpiry(),
        seHistory,
      });
      expect(est.theta).toBeGreaterThan(1.5);
      expect(stop.shouldStop).toBe(false);
    });
  });
});
