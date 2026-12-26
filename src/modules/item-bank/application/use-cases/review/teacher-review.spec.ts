import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  ItemStatus,
  ReviewAction,
  ItemBatchStatus,
  ErrorCode,
} from '@apt/shared-types';
import { mapSoftFlags } from './batch-review-helper';
import { GetTeacherReviewTasksUseCase } from './get-teacher-review-tasks.use-case';
import { GetBatchItemsForReviewUseCase } from './get-batch-items-for-review.use-case';
import {
  EditItemUseCase,
  computeLegacyItemContentHash,
} from './edit-item.use-case';
import { contentFingerprint } from '../../../../item-generation/domain/content-fingerprint';
import { ReviewItemUseCase } from './review-item.use-case';
import { GetTeacherConfirmTasksUseCase } from './get-teacher-confirm-tasks.use-case';
import { GetBatchItemsForConfirmUseCase } from './get-batch-items-for-confirm.use-case';
import { ConfirmItemUseCase } from './confirm-item.use-case';
import { ConfirmAllItemsUseCase } from './confirm-all-items.use-case';

describe('Teacher Review Use Cases (UCGV04, UCGV14, UCGV15)', () => {
  let prismaMock: any;

  beforeEach(() => {
    prismaMock = {
      item: {
        findMany: vi.fn(),
        findUnique: vi.fn(),
        findUniqueOrThrow: vi.fn(),
        findFirst: vi.fn().mockResolvedValue(null),
        update: vi.fn(),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        count: vi.fn().mockResolvedValue(0),
      },
      itemBatch: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'batch-1',
          status: ItemBatchStatus.IN_REVIEW,
          confirmerId: 'teacher-b',
        }),
        update: vi.fn(),
      },
      explanation: {
        findUnique: vi.fn(),
        update: vi.fn(),
        create: vi.fn(),
      },
      itemReviewEvent: {
        create: vi.fn(),
      },
      itemCheckResult: {
        create: vi.fn(),
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      $transaction: vi.fn(async (cb) => cb(prismaMock)),
    };
  });

  describe('GetTeacherReviewTasksUseCase (S33)', () => {
    it('nhóm các câu hỏi theo lô và tính toán tiến độ chính xác', async () => {
      const teacherId = 'teacher-1';
      prismaMock.item.findMany.mockResolvedValue([
        {
          id: 'item-1',
          batchId: 'batch-1',
          status: ItemStatus.DRAFT,
          firstReview: { dueAt: '2026-11-25T23:59:59Z' },
          batch: { id: 'batch-1', name: 'Lô Từ vựng B1', status: 'IN_REVIEW' },
        },
        {
          id: 'item-2',
          batchId: 'batch-1',
          status: ItemStatus.FIRST_APPROVED,
          firstReview: {
            dueAt: '2026-11-25T23:59:59Z',
            action: ReviewAction.APPROVE,
          },
          batch: { id: 'batch-1', name: 'Lô Từ vựng B1', status: 'IN_REVIEW' },
        },
      ]);
      prismaMock.item.count.mockResolvedValue(3);

      const useCase = new GetTeacherReviewTasksUseCase(prismaMock);
      const result = await useCase.execute(teacherId);

      expect(result.batches).toHaveLength(1);
      expect(result.batches[0].batchName).toBe('Lô Từ vựng B1');
      expect(result.batches[0].totalAssigned).toBe(2);
      expect(result.batches[0].decidedCount).toBe(1);
      expect(result.batches[0].pendingCount).toBe(1);
      expect(result.stats.pendingReviews).toBe(1);
      expect(result.stats.pendingConfirms).toBe(3);
    });
  });

  describe('EditItemUseCase (UCGV04)', () => {
    it('chụp originalSnapshot ở lần sửa đầu tiên và cập nhật nội dung thành công', async () => {
      const teacherId = 'teacher-1';
      const existingItem = {
        id: 'item-1',
        batchId: 'batch-1',
        batch: { id: 'batch-1', status: ItemBatchStatus.IN_REVIEW },
        reviewerId: teacherId,
        status: ItemStatus.DRAFT,
        content: 'Original stem',
        options: { A: '1', B: '2', C: '3', D: '4' },
        correctAnswer: 'A',
        firstReview: { dueAt: '2026-11-25T00:00:00Z' },
        explanation: { content: 'Original explanation' },
        checkResults: [],
      };

      prismaMock.item.findUnique.mockResolvedValue(existingItem);
      prismaMock.item.findUniqueOrThrow.mockResolvedValue({
        ...existingItem,
        content: 'Updated stem',
        options: { A: '10', B: '20', C: '30', D: '40' },
      });
      prismaMock.explanation.findUnique.mockResolvedValue({
        content: 'Original explanation',
      });

      const useCase = new EditItemUseCase(prismaMock);
      const result = await useCase.execute(teacherId, 'item-1', {
        content: 'Updated stem',
        options: { A: '10', B: '20', C: '30', D: '40' },
      });

      expect(result.hasEdited).toBe(true);
      expect(prismaMock.itemReviewEvent.create).not.toHaveBeenCalled();
      expect(result.firstReview?.originalSnapshot).toEqual({
        content: 'Original stem',
        options: { A: '1', B: '2', C: '3', D: '4' },
        correctAnswer: 'A',
        explanation: 'Original explanation',
      });
    });

    it('từ chối sửa nếu người gọi không phải reviewerId được giao (NOT_ASSIGNED)', async () => {
      prismaMock.item.findUnique.mockResolvedValue({
        id: 'item-1',
        batchId: 'batch-1',
        batch: { id: 'batch-1', status: ItemBatchStatus.IN_REVIEW },
        reviewerId: 'another-teacher',
        status: ItemStatus.DRAFT,
      });

      const useCase = new EditItemUseCase(prismaMock);
      await expect(
        useCase.execute('teacher-1', 'item-1', { content: 'Hack' }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('từ chối sửa nếu câu không còn ở DRAFT', async () => {
      prismaMock.item.findUnique.mockResolvedValue({
        id: 'item-1',
        batchId: 'batch-1',
        batch: { id: 'batch-1', status: ItemBatchStatus.IN_REVIEW },
        reviewerId: 'teacher-1',
        status: ItemStatus.FIRST_APPROVED,
      });

      const useCase = new EditItemUseCase(prismaMock);
      await expect(
        useCase.execute('teacher-1', 'item-1', { content: 'New' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('chặn trùng theo contentFingerprint chuẩn khi chỉnh sửa (Issue #21 / BR-27)', async () => {
      const existingItem = {
        id: 'item-1',
        batchId: 'batch-1',
        batch: { id: 'batch-1', status: ItemBatchStatus.IN_REVIEW },
        reviewerId: 'teacher-1',
        status: ItemStatus.DRAFT,
        content: 'Original stem',
        options: { A: '1', B: '2', C: '3', D: '4' },
        correctAnswer: 'A',
        firstReview: {},
        explanation: { content: 'Original explanation' },
        checkResults: [],
      };

      prismaMock.item.findUnique.mockResolvedValue(existingItem);
      // Giả lập câu khác trong hệ thống trùng fingerprint chuẩn.
      prismaMock.item.findFirst.mockResolvedValue({ id: 'item-dup' });

      const useCase = new EditItemUseCase(prismaMock);
      const error = await useCase
        .execute('teacher-1', 'item-1', {
          content: 'Updated stem',
          options: { A: '10', B: '20', C: '30', D: '40' },
        })
        .catch((e) => e);

      expect(error).toBeInstanceOf(UnprocessableEntityException);
      expect(error.getResponse()).toMatchObject({
        code: ErrorCode.DUPLICATE_AFTER_EDIT,
      });

      // contentHash lưu DB phải theo contentFingerprint chuẩn, đồng thời vẫn
      // kiểm tra hash legacy để tương thích dữ liệu cũ.
      const expectedHash = contentFingerprint({
        content: 'Updated stem',
        options: { A: '10', B: '20', C: '30', D: '40' },
        correctAnswer: 'A',
        explanation: 'Original explanation',
      });
      const expectedLegacyHash = computeLegacyItemContentHash(
        'Updated stem',
        { A: '10', B: '20', C: '30', D: '40' },
        'Original explanation',
      );
      expect(prismaMock.item.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: { not: 'item-1' },
            status: {
              notIn: [ItemStatus.REJECTED, ItemStatus.AI_REJECTED],
            },
            OR: expect.arrayContaining([
              {
                contentHash: {
                  in: [expectedHash, expectedLegacyHash],
                },
              },
            ]),
          }),
        }),
      );
    });

    it('chặn trùng khi nội dung câu hỏi trùng nguyên văn dù contentHash khác (Issue #21 / BR-27)', async () => {
      const existingItem = {
        id: 'item-1',
        batchId: 'batch-1',
        batch: { id: 'batch-1', status: ItemBatchStatus.IN_REVIEW },
        reviewerId: 'teacher-1',
        status: ItemStatus.DRAFT,
        content: 'Original stem',
        options: { A: '1', B: '2', C: '3', D: '4' },
        correctAnswer: 'A',
        firstReview: {},
        explanation: { content: 'Original explanation' },
        checkResults: [],
      };

      prismaMock.item.findUnique.mockResolvedValue(existingItem);
      // Chỉ khớp nhánh `content` (không phân biệt hoa/thường), hash thì không.
      prismaMock.item.findFirst.mockImplementation(async ({ where }: any) => {
        const contentClause = (where.OR ?? []).find(
          (clause: any) =>
            clause.content?.equals &&
            clause.content.equals.trim().toLowerCase().replace(/\s+/g, ' ') ===
              'duplicate stem',
        );
        return contentClause ? { id: 'item-content-dup' } : null;
      });

      const useCase = new EditItemUseCase(prismaMock);
      const error = await useCase
        .execute('teacher-1', 'item-1', {
          content: '  DUPLICATE   STEM  ',
        })
        .catch((e) => e);

      expect(error).toBeInstanceOf(UnprocessableEntityException);
      expect(error.getResponse()).toMatchObject({
        code: ErrorCode.DUPLICATE_AFTER_EDIT,
      });
    });
  });

  describe('T2 near-duplicate on edit/approve (BR-27, R20)', () => {
    const baseEditItem = (overrides: Record<string, any> = {}) => ({
      id: 'item-1',
      batchId: 'batch-1',
      batch: {
        id: 'batch-1',
        status: ItemBatchStatus.IN_REVIEW,
        source: 'AI_GENERATED',
      },
      reviewerId: 'teacher-1',
      status: ItemStatus.DRAFT,
      content: 'Original stem',
      options: { A: '1', B: '2', C: '3', D: '4' },
      correctAnswer: 'A',
      firstReview: {},
      explanation: { content: 'Original explanation' },
      checkResults: [],
      ...overrides,
    });

    const updatedEditItem = (flags: any[] = []) => ({
      ...baseEditItem(),
      content: 'Updated stem',
      options: { A: '10', B: '20', C: '30', D: '40' },
      checkResults: flags,
    });

    it('T2 HARD (>= 0.85) chặn sửa với 422 DUPLICATE_AFTER_EDIT, không ghi DB', async () => {
      prismaMock.item.findUnique.mockResolvedValue(baseEditItem());
      prismaMock.item.findFirst.mockResolvedValue(null);
      const detector = {
        findNearest: vi.fn().mockResolvedValue({ id: 'item-dup', score: 0.92 }),
      };

      const useCase = new EditItemUseCase(prismaMock, detector as any);
      const error = await useCase
        .execute('teacher-1', 'item-1', {
          content: 'Updated stem',
          options: { A: '10', B: '20', C: '30', D: '40' },
        })
        .catch((e) => e);

      expect(error).toBeInstanceOf(UnprocessableEntityException);
      expect(error.getResponse()).toMatchObject({
        code: ErrorCode.DUPLICATE_AFTER_EDIT,
        details: { matchedItemId: 'item-dup', similarity: 0.92 },
      });
      expect(prismaMock.$transaction).not.toHaveBeenCalled();
      expect(prismaMock.item.updateMany).not.toHaveBeenCalled();
    });

    it('T2 SOFT (0.65..<0.85) cho lưu, ghi ItemCheckResult SOFT checkpoint C1 và trả flags mới', async () => {
      prismaMock.item.findUnique.mockResolvedValue(baseEditItem());
      prismaMock.item.findFirst.mockResolvedValue(null);
      prismaMock.explanation.findUnique.mockResolvedValue({
        content: 'Original explanation',
      });
      const softFlag = {
        level: 'SOFT',
        reasonCodes: ['DUPLICATE_NEAR_SUSPECT'],
        suspectedDuplicateId: 'item-dup',
      };
      prismaMock.item.findUniqueOrThrow.mockResolvedValue(
        updatedEditItem([softFlag]),
      );
      const detector = {
        findNearest: vi.fn().mockResolvedValue({ id: 'item-dup', score: 0.7 }),
      };

      const useCase = new EditItemUseCase(prismaMock, detector as any);
      const result = await useCase.execute('teacher-1', 'item-1', {
        content: 'Updated stem',
        options: { A: '10', B: '20', C: '30', D: '40' },
      });

      expect(result.flags).toEqual([softFlag]);

      const expectedHash = contentFingerprint({
        content: 'Updated stem',
        options: { A: '10', B: '20', C: '30', D: '40' },
        correctAnswer: 'A',
        explanation: 'Original explanation',
      });
      expect(prismaMock.itemCheckResult.create).toHaveBeenCalledWith({
        data: {
          itemId: 'item-1',
          checkpoint: 'C1',
          contentHash: expectedHash,
          level: 'SOFT',
          reasonCodes: ['DUPLICATE_NEAR_SUSPECT'],
          suspectedDuplicateId: 'item-dup',
        },
      });
    });

    it('T2 SOFT với lô IMPORTED ghi checkpoint C2', async () => {
      prismaMock.item.findUnique.mockResolvedValue(
        baseEditItem({
          batch: {
            id: 'batch-1',
            status: ItemBatchStatus.IN_REVIEW,
            source: 'IMPORTED',
          },
        }),
      );
      prismaMock.item.findFirst.mockResolvedValue(null);
      prismaMock.explanation.findUnique.mockResolvedValue(null);
      prismaMock.item.findUniqueOrThrow.mockResolvedValue(updatedEditItem([]));
      const detector = {
        findNearest: vi.fn().mockResolvedValue({ id: 'item-dup', score: 0.66 }),
      };

      const useCase = new EditItemUseCase(prismaMock, detector as any);
      await useCase.execute('teacher-1', 'item-1', { content: 'Updated stem' });

      expect(prismaMock.itemCheckResult.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ checkpoint: 'C2', level: 'SOFT' }),
        }),
      );
    });

    it('sửa lại khi T2 xuống < 0.65: xoá cờ SOFT DUPLICATE_NEAR_SUSPECT cũ và không ghi cờ mới', async () => {
      prismaMock.item.findUnique.mockResolvedValue(
        baseEditItem({
          checkResults: [
            {
              level: 'SOFT',
              reasonCodes: ['DUPLICATE_NEAR_SUSPECT'],
              suspectedDuplicateId: 'item-dup-old',
            },
          ],
        }),
      );
      prismaMock.item.findFirst.mockResolvedValue(null);
      prismaMock.explanation.findUnique.mockResolvedValue({
        content: 'Original explanation',
      });
      // checkResults đã được dọn -> không còn cảnh báo nào.
      prismaMock.item.findUniqueOrThrow.mockResolvedValue(updatedEditItem([]));
      const detector = {
        findNearest: vi.fn().mockResolvedValue({ id: 'item-dup', score: 0.4 }),
      };

      const useCase = new EditItemUseCase(prismaMock, detector as any);
      const result = await useCase.execute('teacher-1', 'item-1', {
        content: 'Updated stem',
        options: { A: '10', B: '20', C: '30', D: '40' },
      });

      // Cờ cũ bị xoá trong cùng transaction.
      expect(prismaMock.itemCheckResult.deleteMany).toHaveBeenCalledWith({
        where: {
          itemId: 'item-1',
          level: 'SOFT',
          reasonCodes: { equals: ['DUPLICATE_NEAR_SUSPECT'] },
        },
      });
      // Không còn ở dải SOFT nên không ghi cờ mới.
      expect(prismaMock.itemCheckResult.create).not.toHaveBeenCalled();
      expect(result.flags).toEqual([]);
    });

    it('sửa lại khi vẫn trong dải SOFT: thay cờ cũ bằng đúng 1 cờ mới (không tích luỹ)', async () => {
      prismaMock.item.findUnique.mockResolvedValue(
        baseEditItem({
          checkResults: [
            {
              level: 'SOFT',
              reasonCodes: ['DUPLICATE_NEAR_SUSPECT'],
              suspectedDuplicateId: 'item-dup-old',
            },
            {
              level: 'SOFT',
              reasonCodes: ['DUPLICATE_NEAR_SUSPECT'],
              suspectedDuplicateId: 'item-dup-older',
            },
          ],
        }),
      );
      prismaMock.item.findFirst.mockResolvedValue(null);
      prismaMock.explanation.findUnique.mockResolvedValue({
        content: 'Original explanation',
      });
      const freshFlag = {
        level: 'SOFT',
        reasonCodes: ['DUPLICATE_NEAR_SUSPECT'],
        suspectedDuplicateId: 'item-dup-new',
      };
      prismaMock.item.findUniqueOrThrow.mockResolvedValue(
        updatedEditItem([freshFlag]),
      );
      const detector = {
        findNearest: vi
          .fn()
          .mockResolvedValue({ id: 'item-dup-new', score: 0.7 }),
      };

      const useCase = new EditItemUseCase(prismaMock, detector as any);
      const result = await useCase.execute('teacher-1', 'item-1', {
        content: 'Updated stem',
        options: { A: '10', B: '20', C: '30', D: '40' },
      });

      expect(prismaMock.itemCheckResult.deleteMany).toHaveBeenCalledTimes(1);
      expect(prismaMock.itemCheckResult.create).toHaveBeenCalledTimes(1);
      expect(result.flags).toEqual([freshFlag]);
    });

    it('không có duplicateDetector: không xoá cờ T2 nào', async () => {
      prismaMock.item.findUnique.mockResolvedValue(baseEditItem());
      prismaMock.item.findFirst.mockResolvedValue(null);
      prismaMock.explanation.findUnique.mockResolvedValue({
        content: 'Original explanation',
      });
      prismaMock.item.findUniqueOrThrow.mockResolvedValue(updatedEditItem([]));

      const useCase = new EditItemUseCase(prismaMock);
      await useCase.execute('teacher-1', 'item-1', { content: 'Updated stem' });

      expect(prismaMock.itemCheckResult.deleteMany).not.toHaveBeenCalled();
      expect(prismaMock.itemCheckResult.create).not.toHaveBeenCalled();
    });

    const approveItem = (overrides: Record<string, any> = {}) => ({
      id: 'item-1',
      batchId: 'batch-1',
      batch: { id: 'batch-1', status: ItemBatchStatus.IN_REVIEW },
      reviewerId: 'teacher-1',
      status: ItemStatus.DRAFT,
      content: 'Sample stem',
      options: { A: '1', B: '2', C: '3', D: '4' },
      firstReview: {},
      ...overrides,
    });

    it('T2 HARD khi APPROVE: chặn duyệt 422 DUPLICATE_AFTER_EDIT và không cập nhật trạng thái', async () => {
      prismaMock.item.findUnique.mockResolvedValue(approveItem());
      const detector = {
        findNearest: vi.fn().mockResolvedValue({ id: 'item-dup', score: 0.88 }),
      };

      const useCase = new ReviewItemUseCase(prismaMock, detector as any);
      const error = await useCase
        .execute('teacher-1', 'item-1', 'APPROVE')
        .catch((e) => e);

      expect(error).toBeInstanceOf(UnprocessableEntityException);
      expect(error.getResponse()).toMatchObject({
        code: ErrorCode.DUPLICATE_AFTER_EDIT,
        details: { matchedItemId: 'item-dup', similarity: 0.88 },
      });
      expect(prismaMock.item.updateMany).not.toHaveBeenCalled();
    });

    it('T2 SOFT khi APPROVE: vẫn cho duyệt (chỉ cảnh báo)', async () => {
      prismaMock.item.findUnique.mockResolvedValue(approveItem());
      const detector = {
        findNearest: vi.fn().mockResolvedValue({ id: 'item-dup', score: 0.7 }),
      };

      const useCase = new ReviewItemUseCase(prismaMock, detector as any);
      const result = await useCase.execute('teacher-1', 'item-1', 'APPROVE');

      expect(result.success).toBe(true);
      expect(result.status).toBe(ItemStatus.FIRST_APPROVED);
      expect(result.batchFinalized).toBe(false);
      expect(prismaMock.itemBatch.update).not.toHaveBeenCalled();
      expect(prismaMock.item.updateMany).toHaveBeenCalled();
    });
  });

  describe('GetBatchItemsForReviewUseCase / ConfirmTasks / GetBatchItemsForConfirm (WP-2.1)', () => {
    it('GetBatchItemsForReviewUseCase ném NotFoundException nếu lô không tồn tại', async () => {
      prismaMock.itemBatch.findUnique.mockResolvedValue(null);
      const useCase = new GetBatchItemsForReviewUseCase(prismaMock);
      await expect(useCase.execute('teacher-1', 'missing')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('GetTeacherConfirmTasksUseCase lọc theo batch.confirmerId (không đọc item.confirmerId)', async () => {
      prismaMock.item.findMany.mockResolvedValue([]);
      prismaMock.item.count.mockResolvedValue(0);

      const useCase = new GetTeacherConfirmTasksUseCase(prismaMock);
      await useCase.execute('teacher-b');

      expect(prismaMock.item.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            batch: { confirmerId: 'teacher-b' },
          }),
        }),
      );
    });

    it('GetBatchItemsForConfirmUseCase chặn B cũ với 403 NOT_ASSIGNED khi batch.confirmerId đã đổi', async () => {
      prismaMock.itemBatch.findUnique.mockResolvedValue({
        id: 'batch-1',
        name: 'Lô 1',
        confirmerId: 'new-teacher-b',
      });

      const useCase = new GetBatchItemsForConfirmUseCase(prismaMock);
      await expect(useCase.execute('old-teacher-b', 'batch-1')).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('T-H5: GetBatchItemsForConfirmUseCase trả danh sách rỗng thay vì 404 khi lô thuộc GV B nhưng chưa có câu sẵn sàng', async () => {
      prismaMock.itemBatch.findUnique.mockResolvedValue({
        id: 'batch-1',
        name: 'Lô 1',
        confirmerId: 'teacher-b',
      });
      prismaMock.item.findMany.mockResolvedValue([]);

      const useCase = new GetBatchItemsForConfirmUseCase(prismaMock);
      const res = await useCase.execute('teacher-b', 'batch-1');
      expect(res).toEqual({
        batchId: 'batch-1',
        batchName: 'Lô 1',
        totalCount: 0,
        decidedCount: 0,
        items: [],
      });
      expect(prismaMock.item.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            OR: expect.arrayContaining([{ status: ItemStatus.FINAL_APPROVED }]),
          }),
        }),
      );
    });

    it('T-H5: GetTeacherConfirmTasksUseCase tính FINAL_APPROVED vào confirmedCount', async () => {
      prismaMock.item.findMany.mockResolvedValue([
        {
          id: 'item-1',
          batchId: 'batch-1',
          status: ItemStatus.FINAL_APPROVED,
          secondReview: {},
          batch: { id: 'batch-1', name: 'Lô 1', status: 'DONE' },
        },
      ]);
      prismaMock.item.count.mockResolvedValue(0);

      const useCase = new GetTeacherConfirmTasksUseCase(prismaMock);
      const res = await useCase.execute('teacher-b');
      expect(res.batches[0].confirmedCount).toBe(1);
      expect(res.batches[0].decidedCount).toBe(1);
    });

    it('T-H1: mapSoftFlags lọc bỏ INDEPENDENT_ANSWER_CHECKED và chỉ giữ cờ SOFT còn lý do', () => {
      expect(
        mapSoftFlags([
          {
            level: 'SOFT',
            reasonCodes: ['INDEPENDENT_ANSWER_CHECKED'],
            suspectedDuplicateId: null,
          },
          {
            level: 'SOFT',
            reasonCodes: [
              'INDEPENDENT_ANSWER_CHECKED',
              'DUPLICATE_NEAR_SUSPECT',
            ],
            suspectedDuplicateId: 'dup-1',
          },
          {
            level: 'HARD',
            reasonCodes: ['DUPLICATE_EXACT'],
            suspectedDuplicateId: 'dup-2',
          },
        ]),
      ).toEqual([
        {
          level: 'SOFT',
          reasonCodes: ['DUPLICATE_NEAR_SUSPECT'],
          suspectedDuplicateId: 'dup-1',
        },
      ]);
    });
  });

  describe('ReviewItemUseCase (UCGV14)', () => {
    it('duyệt câu hỏi chuyển trạng thái sang FIRST_APPROVED và ghi log kiểm toán', async () => {
      const teacherId = 'teacher-1';
      prismaMock.item.findUnique.mockResolvedValue({
        id: 'item-1',
        batchId: 'batch-1',
        batch: { id: 'batch-1', status: ItemBatchStatus.IN_REVIEW },
        reviewerId: teacherId,
        status: ItemStatus.DRAFT,
        content: 'Sample stem',
        options: { A: '1', B: '2', C: '3', D: '4' },
        firstReview: {},
      });

      const useCase = new ReviewItemUseCase(prismaMock);
      const result = await useCase.execute(
        teacherId,
        'item-1',
        'APPROVE',
        'Câu tốt',
      );

      expect(result.success).toBe(true);
      expect(result.status).toBe(ItemStatus.FIRST_APPROVED);
      expect(result.batchFinalized).toBe(false);
      expect(prismaMock.itemBatch.update).not.toHaveBeenCalled();
      expect(prismaMock.item.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: 'item-1',
            reviewerId: teacherId,
            status: ItemStatus.DRAFT,
          }),
          data: expect.objectContaining({
            status: ItemStatus.FIRST_APPROVED,
          }),
        }),
      );
      expect(prismaMock.itemReviewEvent.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          action: ReviewAction.APPROVE,
          actorId: teacherId,
        }),
      });
    });

    it('chặn duyệt nếu phát hiện trùng lặp sau sửa (BR-27 DUPLICATE_AFTER_EDIT)', async () => {
      const teacherId = 'teacher-1';
      prismaMock.item.findUnique.mockResolvedValue({
        id: 'item-1',
        batchId: 'batch-1',
        batch: { id: 'batch-1', status: ItemBatchStatus.IN_REVIEW },
        reviewerId: teacherId,
        status: ItemStatus.DRAFT,
        contentHash: 'hash-dup',
        content: 'Duplicate stem',
        options: { A: '1', B: '2', C: '3', D: '4' },
      });
      // Giả lập phát hiện câu trùng
      prismaMock.item.findFirst.mockResolvedValue({ id: 'item-dup' });

      const useCase = new ReviewItemUseCase(prismaMock);
      await expect(
        useCase.execute(teacherId, 'item-1', 'APPROVE'),
      ).rejects.toThrow(UnprocessableEntityException);
    });

    it('ném lỗi ConflictException khi thao tác đồng thời làm thay đổi trạng thái trước', async () => {
      const teacherId = 'teacher-1';
      prismaMock.item.findUnique.mockResolvedValue({
        id: 'item-1',
        batchId: 'batch-1',
        batch: { id: 'batch-1', status: ItemBatchStatus.IN_REVIEW },
        reviewerId: teacherId,
        status: ItemStatus.DRAFT,
        content: 'Stem',
        options: { A: '1', B: '2', C: '3', D: '4' },
      });
      // updateMany trả về count: 0 (bị tranh chấp ghi đè)
      prismaMock.item.updateMany.mockResolvedValue({ count: 0 });

      const useCase = new ReviewItemUseCase(prismaMock);
      await expect(
        useCase.execute(teacherId, 'item-1', 'APPROVE'),
      ).rejects.toThrow(ConflictException);
    });

    it('chặn REJECT nếu comment rỗng hoặc chỉ toàn khoảng trắng (WP-7.1)', async () => {
      const useCase = new ReviewItemUseCase(prismaMock);
      await expect(
        useCase.execute('teacher-1', 'item-1', 'REJECT', '   '),
      ).rejects.toThrow(BadRequestException);
    });

    it('từ chối câu cuối cùng khi còn 0 câu SECOND_APPROVED -> chuyển thẳng lô sang DONE (WP-6.1)', async () => {
      const teacherId = 'teacher-1';
      prismaMock.item.findUnique.mockResolvedValue({
        id: 'item-1',
        batchId: 'batch-1',
        batch: { id: 'batch-1', status: ItemBatchStatus.IN_REVIEW },
        reviewerId: teacherId,
        status: ItemStatus.DRAFT,
        content: 'Sample stem',
        options: { A: '1', B: '2', C: '3', D: '4' },
        firstReview: {},
      });
      prismaMock.item.count
        .mockResolvedValueOnce(0) // remainingUnfinished = 0
        .mockResolvedValueOnce(0); // secondApprovedCount = 0 -> DONE

      const useCase = new ReviewItemUseCase(prismaMock);
      const result = await useCase.execute(
        teacherId,
        'item-1',
        'REJECT',
        'Sai kiến thức ngữ pháp',
      );

      expect(result.success).toBe(true);
      expect(result.status).toBe(ItemStatus.REJECTED);
      expect(result.batchFinalized).toBe(true);
      expect(prismaMock.itemBatch.update).toHaveBeenCalledWith({
        where: { id: 'batch-1' },
        data: { status: ItemBatchStatus.DONE },
      });
      expect(prismaMock.itemReviewEvent.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          action: ReviewAction.REJECT,
          details: { comment: 'Sai kiến thức ngữ pháp' },
        }),
      });
    });
  });

  describe('ConfirmItemUseCase (UCGV15)', () => {
    it('GV B xác nhận câu chuyển sang SECOND_APPROVED và tự động chốt lô READY_TO_FINALIZE nếu còn >= 1 câu SECOND_APPROVED', async () => {
      const teacherId = 'teacher-b';
      prismaMock.item.findUnique.mockResolvedValue({
        id: 'item-1',
        batchId: 'batch-1',
        batch: {
          id: 'batch-1',
          status: ItemBatchStatus.IN_REVIEW,
          confirmerId: teacherId,
        },
        status: ItemStatus.FIRST_APPROVED,
        secondReview: {},
      });
      prismaMock.item.count
        .mockResolvedValueOnce(0) // remainingUnfinished = 0
        .mockResolvedValueOnce(1); // >= 1 SECOND_APPROVED -> READY_TO_FINALIZE

      const useCase = new ConfirmItemUseCase(prismaMock);
      const result = await useCase.execute(teacherId, 'item-1', 'CONFIRM');

      expect(result.success).toBe(true);
      expect(result.status).toBe(ItemStatus.SECOND_APPROVED);
      expect(result.batchFinalized).toBe(true);
      expect(prismaMock.itemBatch.update).toHaveBeenCalledWith({
        where: { id: 'batch-1' },
        data: { status: ItemBatchStatus.READY_TO_FINALIZE },
      });
    });

    it('chặn GV B cũ (không còn là batch.confirmerId) với ForbiddenException (WP-2.1)', async () => {
      prismaMock.item.findUnique.mockResolvedValue({
        id: 'item-1',
        batchId: 'batch-1',
        batch: {
          id: 'batch-1',
          status: ItemBatchStatus.IN_REVIEW,
          confirmerId: 'new-teacher-b',
        },
        status: ItemStatus.FIRST_APPROVED,
        secondReview: {},
      });

      const useCase = new ConfirmItemUseCase(prismaMock);
      await expect(
        useCase.execute('old-teacher-b', 'item-1', 'CONFIRM'),
      ).rejects.toThrow(ForbiddenException);
    });

    it('chặn REMOVE nếu thiếu comment hoặc chỉ toàn khoảng trắng (WP-7.1)', async () => {
      const useCase = new ConfirmItemUseCase(prismaMock);
      await expect(
        useCase.execute('teacher-b', 'item-1', 'REMOVE', '  '),
      ).rejects.toThrow(BadRequestException);
    });

    it('GV B loại bỏ câu chuyển sang REJECTED', async () => {
      const teacherId = 'teacher-b';
      prismaMock.item.findUnique.mockResolvedValue({
        id: 'item-1',
        batchId: 'batch-1',
        batch: {
          id: 'batch-1',
          status: ItemBatchStatus.IN_REVIEW,
          confirmerId: teacherId,
        },
        status: ItemStatus.FIRST_APPROVED,
        secondReview: {},
      });
      prismaMock.item.count.mockResolvedValue(2); // còn câu khác chưa xong

      const useCase = new ConfirmItemUseCase(prismaMock);
      const result = await useCase.execute(
        teacherId,
        'item-1',
        'REMOVE',
        'Không đạt chuẩn B2',
      );

      expect(result.success).toBe(true);
      expect(result.status).toBe(ItemStatus.REJECTED);
      expect(result.batchFinalized).toBe(false);
    });
  });

  describe('ConfirmAllItemsUseCase (UCGV15)', () => {
    it('xác nhận hàng loạt tất cả câu FIRST_APPROVED trong lô và ghi log CONFIRM_ALL', async () => {
      const teacherId = 'teacher-b';
      prismaMock.itemBatch.findUnique.mockResolvedValue({
        id: 'batch-1',
        status: ItemBatchStatus.IN_REVIEW,
        confirmerId: teacherId,
      });
      prismaMock.item.findMany.mockResolvedValue([
        { id: 'item-1', secondReview: {} },
        { id: 'item-2', secondReview: {} },
      ]);
      prismaMock.item.count
        .mockResolvedValueOnce(0) // remainingUnfinished
        .mockResolvedValueOnce(2); // 2 câu SECOND_APPROVED -> READY_TO_FINALIZE

      const useCase = new ConfirmAllItemsUseCase(prismaMock);
      const result = await useCase.execute(teacherId, 'batch-1');

      expect(result.success).toBe(true);
      expect(result.confirmedCount).toBe(2);
      expect(result.batchFinalized).toBe(true);
      expect(prismaMock.itemReviewEvent.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          batchId: 'batch-1',
          itemId: null,
          action: ReviewAction.CONFIRM_ALL,
          details: {
            updatedCount: 2,
            itemIds: ['item-1', 'item-2'],
          },
        }),
      });
    });

    it('chặn ConfirmAll khi lô không ở trạng thái IN_REVIEW (ConflictException)', async () => {
      prismaMock.itemBatch.findUnique.mockResolvedValue({
        id: 'batch-1',
        status: ItemBatchStatus.DONE,
        confirmerId: 'teacher-b',
      });

      const useCase = new ConfirmAllItemsUseCase(prismaMock);
      await expect(useCase.execute('teacher-b', 'batch-1')).rejects.toThrow(
        ConflictException,
      );
    });
  });
});
