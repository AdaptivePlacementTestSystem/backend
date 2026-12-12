import { Skill } from '../../../item-bank/domain/enums/skill.enum';
import { ItemEntity } from '../../../item-bank/domain/entities/item.entity';
import { AbilityEstimateEntity } from '../entities/ability-estimate.entity';

export interface StoppingCriterionResult {
  shouldStop: boolean;
  reason?:
    'MAX_ITEMS_REACHED' | 'SE_THRESHOLD' | 'ITEM_BANK_BOUNDARY' | 'TIMEOUT';
}

export interface ICATEngineDomainService {
  pickNextSkill(
    lastSkillPicked: Skill | null,
    randomSource?: () => number,
  ): Skill;
  selectNextItem(
    candidates: ItemEntity[],
    randomSource?: () => number,
  ): ItemEntity | null;
  computeEAP(
    responses: Array<{ irtB: number; isCorrect: boolean }>,
  ): AbilityEstimateEntity;
  checkStoppingCriterion(params: {
    itemCount: number;
    standardError: number;
    currentTheta: number;
    expiresAt: Date;
    /**
     * Lịch sử SE theo thứ tự thời gian [SE_0, ..., SE_k] (SE_k = standardError hiện tại).
     * Dùng cho điều kiện hội tụ ΔSE < 0.01 trong 3 câu liên tiếp của Outlier Early Stop
     * (SRS Mục 4.5, DC-46).
     */
    seHistory?: number[];
  }): StoppingCriterionResult;
}
