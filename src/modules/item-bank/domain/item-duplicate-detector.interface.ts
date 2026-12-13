/**
 * Port phát hiện câu hỏi gần trùng (T2) cho luồng GV A sửa/duyệt (SRS IXb, BR-27, R20).
 *
 * Domain chỉ biết hợp đồng; adapter PostgreSQL `pg_trgm` và fallback trigram trong
 * ứng dụng đều cài cùng interface nên có thể thay thế mà không sửa use case
 * (Strategy/Adapter — điểm mở rộng cho T3 semantic sau này).
 */
export interface ItemDuplicateMatch {
  id: string;
  score: number;
}

export interface ItemDuplicateDetector {
  /** Trả câu gần giống nhất (khác `excludeItemId`, bỏ REJECTED/AI_REJECTED) hoặc null. */
  findNearest(
    content: string,
    excludeItemId: string,
  ): Promise<ItemDuplicateMatch | null>;
}

export const ITEM_DUPLICATE_DETECTOR = Symbol('ITEM_DUPLICATE_DETECTOR');
