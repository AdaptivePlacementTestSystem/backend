import { Injectable } from '@nestjs/common';
import { ItemStatus } from '@apt/shared-types';
import { PrismaService } from '../../../../shared/prisma/prisma.service';
import { trigramSimilarity } from '../../../item-generation/domain/text-similarity';
import {
  ItemDuplicateDetector,
  ItemDuplicateMatch,
} from '../../domain/item-duplicate-detector.interface';

/**
 * Adapter T2 mặc định: ưu tiên `pg_trgm` (dùng index GIN), tự động fallback
 * sang trigram Jaccard tính trong ứng dụng khi extension/DB không khả dụng
 * (SRS R20, DG-04).
 */
@Injectable()
export class PgTrgmDuplicateDetector implements ItemDuplicateDetector {
  constructor(private readonly prisma: PrismaService) {}

  async findNearest(
    content: string,
    excludeItemId: string,
  ): Promise<ItemDuplicateMatch | null> {
    const normalized = (content ?? '').trim();
    if (!normalized) return null;

    try {
      const rows = await this.prisma.$queryRaw<
        Array<{ id: string; score: number }>
      >`SELECT id::text AS id, similarity(content, ${normalized})::float8 AS score
        FROM items
        WHERE id <> ${excludeItemId}::uuid
          AND status NOT IN ('REJECTED', 'AI_REJECTED')
        ORDER BY score DESC NULLS LAST
        LIMIT 1`;

      const row = Array.isArray(rows) ? rows[0] : undefined;
      if (!row) return null;
      if (row.score === null || row.score === undefined) return null;
      const score = Number(row.score);
      // Bảo vệ trước dữ liệu bất thường (NULL/NaN từ DB): coi như không có ứng viên.
      if (!Number.isFinite(score)) return null;
      return { id: row.id, score };
    } catch {
      // Không có pg_trgm (hoặc id không phải UUID): tính T2 trong ứng dụng.
      return this.findNearestInApp(normalized, excludeItemId);
    }
  }

  private async findNearestInApp(
    content: string,
    excludeItemId: string,
  ): Promise<ItemDuplicateMatch | null> {
    const candidates = await this.prisma.item.findMany({
      where: {
        id: { not: excludeItemId },
        status: { notIn: [ItemStatus.REJECTED, ItemStatus.AI_REJECTED] },
      },
      select: { id: true, content: true },
    });

    let best: ItemDuplicateMatch | null = null;
    for (const candidate of candidates) {
      const score = trigramSimilarity(content, candidate.content ?? '');
      if (!best || score > best.score) best = { id: candidate.id, score };
    }
    return best;
  }
}
