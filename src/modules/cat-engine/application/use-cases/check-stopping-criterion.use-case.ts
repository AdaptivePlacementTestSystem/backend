import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { StoppingCriterionResult } from '../../domain/services/cat-engine.domain-service';

export interface CheckStoppingParams {
  itemCount: number;
  standardError: number;
  currentTheta: number;
  /** Hạn phiên = min(startedAt + durationMinutes của kỳ, closesAt), tính lúc bắt đầu phiên (DC-20). */
  expiresAt: Date;
  /**
   * Lịch sử SE theo thứ tự thời gian [SE_0, ..., SE_k] với SE_k là `standardError` hiện tại.
   * Dùng để kiểm tra điều kiện hội tụ ΔSE < 0.01 trong 3 câu liên tiếp (SRS Mục 4.5, DC-46).
   */
  seHistory?: number[];
}

/**
 * F-03: CAT Engine — checkStoppingCriterion()
 * Kiểm tra 4 điều kiện dừng theo đúng thứ tự ưu tiên (SRS Mục 4.5, Luong_Hoat_Dong_CATEngine.md):
 * 1. SE < 0.45 -> 'SE_THRESHOLD' (đủ tin cậy; DC-46 nâng ngưỡng 0.35 -> 0.45 cho Rasch 1PL)
 * 2. Outlier Early Stop: θ > 1.5 hoặc θ < -2.5, sau ≥ 8 câu VÀ ΔSE < 0.01 trong 3 câu liên tiếp
 *    (SE đi ngang) -> 'ITEM_BANK_BOUNDARY'
 * 3. Đã hỏi đủ 25 câu -> 'MAX_ITEMS_REACHED'
 * 4. Hết hạn phiên (expiresAt, DC-20) -> 'TIMEOUT'
 */
@Injectable()
export class CheckStoppingCriterionUseCase {
  private readonly seThreshold: number;
  private readonly maxItems: number;
  private readonly outlierThetaMin: number;
  private readonly outlierThetaMax: number;
  private readonly outlierMinItems: number;
  private readonly outlierSeDelta: number;

  constructor(private readonly configService: ConfigService) {
    this.seThreshold =
      this.configService.get<number>('cat.seThreshold') ?? 0.45;
    this.maxItems = this.configService.get<number>('cat.maxItems') ?? 25;
    this.outlierThetaMin =
      this.configService.get<number>('cat.outlierThetaMin') ??
      this.configService.get<number>('cat.boundaryBMin') ??
      -2.5;
    this.outlierThetaMax =
      this.configService.get<number>('cat.outlierThetaMax') ??
      this.configService.get<number>('cat.boundaryBMax') ??
      1.5;
    this.outlierMinItems =
      this.configService.get<number>('cat.outlierMinItems') ??
      this.configService.get<number>('cat.boundaryMinItems') ??
      8;
    this.outlierSeDelta =
      this.configService.get<number>('cat.outlierSeDelta') ?? 0.01;
  }

  execute(params: CheckStoppingParams): StoppingCriterionResult {
    // 1. Ưu tiên 1: Đạt ngưỡng sai số chuẩn SE < 0.45 (DC-46)
    if (params.standardError < this.seThreshold) {
      return {
        shouldStop: true,
        reason: 'SE_THRESHOLD',
      };
    }

    // 2. Ưu tiên 2: Outlier Early Stop — θ ngoài vùng Item Bank sau >= 8 câu
    // VÀ SE đã đi ngang (ΔSE < 0.01 trong 3 câu liên tiếp), SRS Mục 4.5 & DC-46.
    if (
      params.itemCount >= this.outlierMinItems &&
      (params.currentTheta < this.outlierThetaMin ||
        params.currentTheta > this.outlierThetaMax) &&
      this.isSeConverged(params.seHistory)
    ) {
      return {
        shouldStop: true,
        reason: 'ITEM_BANK_BOUNDARY',
      };
    }

    // 3. Ưu tiên 3: Hết số câu tối đa (25 câu)
    if (params.itemCount >= this.maxItems) {
      return {
        shouldStop: true,
        reason: 'MAX_ITEMS_REACHED',
      };
    }

    // 4. Ưu tiên 4: Hết hạn phiên thi (expiresAt do kỳ thi quyết định)
    if (Date.now() >= new Date(params.expiresAt).getTime()) {
      return {
        shouldStop: true,
        reason: 'TIMEOUT',
      };
    }

    // Chưa thỏa điều kiện dừng -> tiếp tục bài thi
    return {
      shouldStop: false,
    };
  }

  /**
   * SE đi ngang 3 câu liên tiếp: |SE_k - SE_{k-1}| < Δ và |SE_{k-1} - SE_{k-2}| < Δ.
   * Yêu cầu `seHistory` có ít nhất 3 phần tử hữu hạn; thiếu dữ liệu -> chưa hội tụ.
   */
  private isSeConverged(seHistory?: number[]): boolean {
    if (!seHistory || seHistory.length < 3) {
      return false;
    }

    const n = seHistory.length;
    const se0 = seHistory[n - 3];
    const se1 = seHistory[n - 2];
    const se2 = seHistory[n - 1];
    if (
      !Number.isFinite(se0) ||
      !Number.isFinite(se1) ||
      !Number.isFinite(se2)
    ) {
      return false;
    }

    const dSE1 = Math.abs(se2 - se1);
    const dSE2 = Math.abs(se1 - se0);
    return dSE1 < this.outlierSeDelta && dSE2 < this.outlierSeDelta;
  }
}
