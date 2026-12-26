import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  ConflictException,
  UnprocessableEntityException,
  Optional,
  Inject,
} from '@nestjs/common';
import { PrismaService } from '../../../../../shared/prisma/prisma.service';
import {
  EditItemDto,
  ReviewItemDetailDto,
  OptionMap,
} from '../../dto/teacher-review.dto';
import {
  ItemStatus,
  ItemBatchStatus,
  ItemBatchSource,
  ErrorCode,
} from '@apt/shared-types';
import * as crypto from 'crypto';
import {
  lockAndAssertBatchInReview,
  mapSoftFlags,
} from './batch-review-helper';
import { contentFingerprint } from '../../../../item-generation/domain/content-fingerprint';
import { classifySimilarity } from '../../../../item-generation/domain/text-similarity';
import { readT2Thresholds } from '../../../../item-generation/domain/duplicate-config';
import {
  ITEM_DUPLICATE_DETECTOR,
  ItemDuplicateDetector,
} from '../../../domain/item-duplicate-detector.interface';

const normalizeContent = (content: string | null | undefined) =>
  (content || '').trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * @deprecated Hash legacy do EditItemUseCase tự sinh trước đây
 * (`${content}###${options}###${explanation}`). Giữ lại để truy vấn các bản ghi
 * cũ chưa được migrate sang `contentFingerprint` chuẩn.
 */
export function computeLegacyItemContentHash(
  content: string,
  options?: OptionMap,
  explanation?: string,
): string {
  const normContent = normalizeContent(content);
  const optStr = options
    ? ['A', 'B', 'C', 'D']
        .map(
          (k) =>
            `${k}:${(options[k as keyof OptionMap] || '').trim().toLowerCase()}`,
        )
        .join('|')
    : '';
  const normExp = normalizeContent(explanation);
  return crypto
    .createHash('sha256')
    .update(`${normContent}###${optStr}###${normExp}`)
    .digest('hex');
}

@Injectable()
export class EditItemUseCase {
  constructor(
    private readonly prisma: PrismaService,
    @Optional()
    @Inject(ITEM_DUPLICATE_DETECTOR)
    private readonly duplicateDetector?: ItemDuplicateDetector,
  ) {}

  async execute(
    teacherId: string,
    itemId: string,
    dto: EditItemDto,
  ): Promise<ReviewItemDetailDto> {
    const item = await this.prisma.item.findUnique({
      where: { id: itemId },
      include: {
        batch: { select: { id: true, status: true, source: true } },
        explanation: true,
      },
    });

    if (!item) {
      throw new NotFoundException(`Không tìm thấy câu hỏi: ${itemId}`);
    }

    if (item.reviewerId !== teacherId) {
      throw new ForbiddenException({
        code: ErrorCode.NOT_ASSIGNED,
        message: 'Bạn không được phân công duyệt câu hỏi này (NOT_ASSIGNED)',
      });
    }

    if (item.batch?.status !== ItemBatchStatus.IN_REVIEW) {
      throw new ConflictException({
        code: ErrorCode.CONFLICT,
        message: 'Lô câu hỏi không còn ở trạng thái đang duyệt (IN_REVIEW).',
      });
    }

    if (item.status !== ItemStatus.DRAFT) {
      throw new BadRequestException(
        'Chỉ có thể chỉnh sửa câu hỏi khi đang ở trạng thái DRAFT',
      );
    }

    // 1. Kiểm tra luật cứng nếu có cập nhật (BR-27: hỏng => 422 INVALID_AFTER_EDIT)
    if (dto.options) {
      const { A, B, C, D } = dto.options;
      if (!A?.trim() || !B?.trim() || !C?.trim() || !D?.trim()) {
        throw new UnprocessableEntityException({
          code: ErrorCode.INVALID_AFTER_EDIT,
          message: 'Bốn phương án A, B, C, D không được để trống',
        });
      }
      const uniqueOptions = new Set([A.trim(), B.trim(), C.trim(), D.trim()]);
      if (uniqueOptions.size < 4) {
        throw new UnprocessableEntityException({
          code: ErrorCode.INVALID_AFTER_EDIT,
          message: 'Bốn phương án trả lời phải khác nhau',
        });
      }
    }

    if (dto.correctAnswer) {
      const validAnswers = ['A', 'B', 'C', 'D'];
      if (!validAnswers.includes(dto.correctAnswer.toUpperCase())) {
        throw new UnprocessableEntityException({
          code: ErrorCode.INVALID_AFTER_EDIT,
          message: 'Đáp án đúng phải là một trong các giá trị A, B, C, D',
        });
      }
    }

    if (dto.content !== undefined && !dto.content.trim()) {
      throw new UnprocessableEntityException({
        code: ErrorCode.INVALID_AFTER_EDIT,
        message: 'Nội dung câu hỏi không được để trống',
      });
    }

    const finalContent = dto.content?.trim() || item.content;
    const finalOptions = dto.options
      ? (dto.options as OptionMap)
      : (item.options as unknown as OptionMap);
    const finalCorrectAnswer = dto.correctAnswer
      ? dto.correctAnswer.toUpperCase()
      : item.correctAnswer;
    const finalExplanation =
      dto.explanation !== undefined
        ? dto.explanation.trim()
        : item.explanation?.content || '';
    // Hash chuẩn dùng chung toàn hệ thống (C1/C2/C3 và EditItem) — Issue #21.
    const newContentHash = contentFingerprint({
      content: finalContent,
      options: finalOptions as unknown as Record<string, string>,
      correctAnswer: finalCorrectAnswer,
      explanation: finalExplanation,
    });
    // Hash legacy (dữ liệu cũ chưa migrate) để vẫn chặn được trùng lặp.
    const legacyContentHash = computeLegacyItemContentHash(
      finalContent,
      finalOptions,
      finalExplanation,
    );
    const normalizedFinalContent = normalizeContent(finalContent);

    // T1 duplicate check (BR-27): kiểm tra trùng hash với các câu khác không bị loại.
    // - Khớp contentHash chuẩn (contentFingerprint) hoặc hash legacy.
    // - Hoặc trùng nguyên văn nội dung câu hỏi `content` (không phân biệt hoa/thường).
    let duplicate = await this.prisma.item.findFirst({
      where: {
        id: { not: itemId },
        status: { notIn: [ItemStatus.REJECTED, ItemStatus.AI_REJECTED] },
        OR: [
          { contentHash: { in: [newContentHash, legacyContentHash] } },
          { content: { equals: finalContent, mode: 'insensitive' } },
        ],
      },
      select: { id: true },
    });

    // Fallback: bắt trường hợp `content` chỉ khác nhau về khoảng trắng
    // (DB `equals` không chuẩn hóa được whitespace).
    if (!duplicate) {
      const candidates = await this.prisma.item.findFirst({
        where: {
          id: { not: itemId },
          status: { notIn: [ItemStatus.REJECTED, ItemStatus.AI_REJECTED] },
          content: {
            contains: normalizedFinalContent,
            mode: 'insensitive',
          },
        },
        select: { id: true, content: true },
      });
      if (
        candidates &&
        normalizeContent(candidates.content) === normalizedFinalContent
      ) {
        duplicate = { id: candidates.id };
      }
    }

    if (duplicate) {
      throw new UnprocessableEntityException({
        code: ErrorCode.DUPLICATE_AFTER_EDIT,
        message:
          'Nội dung câu hỏi sau khi chỉnh sửa bị trùng lặp với câu hỏi khác trong hệ thống.',
      });
    }

    // Sau T1: chạy T2 (gần trùng). HARD chặn 422; SOFT cho lưu + gắn cờ cảnh báo.
    const duplicateMatch = this.duplicateDetector
      ? await this.duplicateDetector.findNearest(finalContent, itemId)
      : null;
    const duplicateLevel = duplicateMatch
      ? classifySimilarity(duplicateMatch.score, readT2Thresholds())
      : 'NONE';

    if (duplicateMatch && duplicateLevel === 'HARD') {
      throw new UnprocessableEntityException({
        code: ErrorCode.DUPLICATE_AFTER_EDIT,
        message:
          'Nội dung câu hỏi sau khi chỉnh sửa gần trùng với câu hỏi khác trong hệ thống (độ tương đồng cao).',
        details: {
          matchedItemId: duplicateMatch.id,
          similarity: duplicateMatch.score,
        },
      });
    }

    // 2. Chụp Snapshot bản gốc (GHI MỘT LẦN DUY NHẤT trước khi sửa lần đầu)
    const firstReview = (item.firstReview as Record<string, any>) || {};
    let originalSnapshot = firstReview.originalSnapshot || null;

    if (!originalSnapshot) {
      originalSnapshot = {
        content: item.content,
        options: item.options as unknown as OptionMap,
        correctAnswer: item.correctAnswer,
        explanation: item.explanation?.content || '',
      };
    }

    const updatedFirstReview: Record<string, any> = {
      ...firstReview,
      originalSnapshot,
    };

    // 3. Cập nhật vào cơ sở dữ liệu trong 1 Transaction có điều kiện nguyên tử
    await this.prisma.$transaction(async (tx) => {
      await lockAndAssertBatchInReview(tx, item.batchId);

      // Cập nhật câu hỏi có kiểm tra người được giao và trạng thái
      const updateResult = await tx.item.updateMany({
        where: {
          id: itemId,
          reviewerId: teacherId,
          status: ItemStatus.DRAFT,
          batch: {
            status: ItemBatchStatus.IN_REVIEW,
          },
        },
        data: {
          content: finalContent,
          options: finalOptions as any,
          correctAnswer: finalCorrectAnswer,
          contentHash: newContentHash,
          firstReview: updatedFirstReview,
        },
      });

      if (updateResult.count === 0) {
        throw new ConflictException({
          code: ErrorCode.CONFLICT,
          message:
            'Không thể chỉnh sửa do câu hỏi đã đổi trạng thái hoặc bạn không còn được phân công.',
        });
      }

      // Cập nhật lời giải thích nếu có
      if (dto.explanation !== undefined) {
        if (item.explanation) {
          await tx.explanation.update({
            where: { itemId },
            data: { content: dto.explanation.trim() },
          });
        } else if (dto.explanation.trim()) {
          await tx.explanation.create({
            data: {
              itemId,
              content: dto.explanation.trim(),
            },
          });
        }
      }

      // T2 SOFT: lưu cảnh báo gần trùng để GV B / Admin thấy khi xem lại (R20, DG-04).
      // Xoá cờ T2 cũ trước khi ghi cờ mới để tránh tích luỹ bản ghi trùng lặp
      // và để câu đã hết gần trùng (score < 0.65) không còn cảnh báo cũ.
      if (this.duplicateDetector) {
        await tx.itemCheckResult.deleteMany({
          where: {
            itemId,
            level: 'SOFT',
            reasonCodes: { equals: ['DUPLICATE_NEAR_SUSPECT'] },
          },
        });
      }

      if (duplicateMatch && duplicateLevel === 'SOFT') {
        await tx.itemCheckResult.create({
          data: {
            itemId,
            checkpoint:
              item.batch?.source === ItemBatchSource.IMPORTED ? 'C2' : 'C1',
            contentHash: newContentHash,
            level: 'SOFT',
            reasonCodes: ['DUPLICATE_NEAR_SUSPECT'],
            suspectedDuplicateId: duplicateMatch.id,
          },
        });
      }
    });

    const [updated, refreshedExplanation] = await Promise.all([
      this.prisma.item.findUniqueOrThrow({
        where: { id: itemId },
        include: {
          checkResults: {
            where: { level: 'SOFT' },
            select: {
              level: true,
              reasonCodes: true,
              suspectedDuplicateId: true,
            },
          },
        },
      }),
      this.prisma.explanation.findUnique({ where: { itemId } }),
    ]);

    return {
      id: updated.id,
      content: updated.content,
      options: updated.options as unknown as OptionMap,
      correctAnswer: updated.correctAnswer,
      skill: updated.skill,
      cefrTarget: updated.cefrTarget,
      topicTag: updated.topicTag,
      irtB: updated.irtB,
      status: updated.status,
      explanation: refreshedExplanation?.content || '',
      firstReview: {
        dueAt: updatedFirstReview.dueAt,
        action: updatedFirstReview.action || null,
        reviewedAt: updatedFirstReview.reviewedAt || null,
        comment: updatedFirstReview.comment || null,
        originalSnapshot,
      },
      hasEdited: true,
      flags: mapSoftFlags(updated.checkResults ?? []),
    };
  }
}
