import {
  BadRequestException,
  ConflictException,
  GoneException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ExamRoundStatus } from '@apt/shared-types';
import { describe, expect, it, vi } from 'vitest';
import { RosterGridUseCase } from './roster-grid.use-case';

const openRound = {
  id: 'round-1',
  status: ExamRoundStatus.DRAFT,
  opensAt: new Date(Date.now() + 3_600_000),
  closesAt: new Date(Date.now() + 7_200_000),
};

const closedRound = {
  id: 'round-closed',
  status: ExamRoundStatus.CLOSED,
  opensAt: new Date(Date.now() - 7_200_000),
  closesAt: new Date(Date.now() - 3_600_000),
};

function createMocks() {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    examRound: { findUnique: vi.fn().mockResolvedValue(openRound) },
    rosterImportEvent: {
      findUnique: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({}),
    },
    user: { count: vi.fn().mockResolvedValue(1) },
    examRoundParticipant: {
      count: vi.fn().mockResolvedValue(0),
      createMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const prisma = {
    examRound: { findUnique: vi.fn().mockResolvedValue(openRound) },
    rosterImportEvent: { findUnique: vi.fn().mockResolvedValue(null) },
    studentProfile: { findMany: vi.fn().mockResolvedValue([]) },
    examRoundParticipant: { findMany: vi.fn().mockResolvedValue([]) },
    $transaction: vi.fn((fn: (client: typeof tx) => unknown) => fn(tx)),
  };
  const parser = {
    read: vi.fn().mockResolvedValue([]),
    template: vi.fn().mockResolvedValue(Buffer.from('xlsx')),
  };
  const grid = {
    snapshot: vi.fn().mockResolvedValue(null),
    clearCommitted: vi.fn().mockResolvedValue(undefined),
    merge: vi.fn().mockResolvedValue(0),
    hasExpired: vi.fn().mockResolvedValue(false),
    remove: vi.fn().mockResolvedValue(undefined),
    clear: vi.fn().mockResolvedValue(undefined),
    acquireSave: vi.fn().mockResolvedValue(true),
    releaseSave: vi.fn().mockResolvedValue(undefined),
  };
  const useCase = new RosterGridUseCase(
    prisma as never,
    parser as never,
    grid as never,
  );
  return { useCase, prisma, tx, parser, grid };
}

describe('RosterGridUseCase', () => {
  it('từ chối khi kỳ thi không tồn tại hoặc đã đóng', async () => {
    const { useCase, prisma } = createMocks();
    prisma.examRound.findUnique.mockResolvedValueOnce(null);
    await expect(useCase.load('a1', 'missing')).rejects.toThrow(
      NotFoundException,
    );

    prisma.examRound.findUnique.mockResolvedValueOnce(closedRound);
    await expect(useCase.template('round-closed')).rejects.toThrow(
      ConflictException,
    );
  });

  it('trả về file mẫu, tải lưới, xóa dòng và xóa trắng lưới', async () => {
    const { useCase, grid, prisma } = createMocks();
    const tpl = await useCase.template('round-1');
    expect(tpl.buffer.toString()).toBe('xlsx');
    expect(tpl.filename).toMatch(/^mau-import-thi-sinh-.+\.xlsx$/);

    // load trả về lưới rỗng khi chưa hết hạn
    expect(await useCase.load('a1', 'round-1')).toEqual({
      grid: [],
      operationId: null,
    });

    // load báo 410 khi lưới hết hạn
    grid.hasExpired.mockResolvedValueOnce(true);
    await expect(useCase.load('a1', 'round-1')).rejects.toThrow(GoneException);

    // currentGrid dọn lưới nếu operationId đã commit
    grid.snapshot
      .mockResolvedValueOnce({ operationId: 'op-done', rows: [] })
      .mockResolvedValueOnce({ operationId: 'op-new', rows: [] });
    prisma.rosterImportEvent.findUnique.mockResolvedValueOnce({
      operationId: 'op-done',
      adminId: 'a1',
      roundId: 'round-1',
      addedCount: 2,
    });
    expect(await useCase.load('a1', 'round-1')).toEqual({
      grid: [],
      operationId: 'op-new',
    });
    expect(grid.clearCommitted).toHaveBeenCalledWith(
      'a1',
      'round-1',
      'op-done',
    );

    // remove báo 410 khi hết hạn, ngược lại xóa và load lại
    grid.hasExpired.mockResolvedValueOnce(true);
    await expect(useCase.remove('a1', 'round-1', 's1')).rejects.toThrow(
      GoneException,
    );
    await useCase.remove('a1', 'round-1', 's1');
    expect(grid.remove).toHaveBeenCalledWith('a1', 'round-1', 's1');

    await useCase.clear('a1', 'round-1');
    expect(grid.clear).toHaveBeenCalledWith('a1', 'round-1');
  });

  it('upload phân loại đủ các trường hợp lỗi, trùng, đã có trong kỳ và hợp lệ', async () => {
    const { useCase, prisma, parser, grid } = createMocks();
    await expect(useCase.upload('a1', 'round-1')).rejects.toThrow(
      BadRequestException,
    );

    parser.read.mockResolvedValueOnce([
      { row: 2, studentCode: '', note: '', error: 'Thiếu MSSV' },
      { row: 3, studentCode: 'SV999', note: '' },
      { row: 4, studentCode: 'SV001', note: 'N1' },
      { row: 5, studentCode: 'SV001', note: 'dup' },
      { row: 6, studentCode: 'SV002', note: 'in round' },
    ]);
    prisma.studentProfile.findMany.mockResolvedValueOnce([
      { studentCode: 'SV001', userId: 'u1' },
      { studentCode: 'SV002', userId: 'u2' },
    ]);
    prisma.examRoundParticipant.findMany.mockResolvedValueOnce([
      { studentId: 'u2' },
    ]);
    grid.merge.mockResolvedValueOnce(1);
    grid.snapshot.mockResolvedValueOnce(null).mockResolvedValueOnce({
      operationId: 'op-1',
      rows: [{ studentId: 'u1', studentCode: 'SV001', note: 'N1' }],
    });

    const res = await useCase.upload('a1', 'round-1', {
      buffer: Buffer.from('x'),
      originalname: 'roster.xlsx',
    });
    expect(res.added).toBe(1);
    expect(res.operationId).toBe('op-1');
    expect(res.rejected).toHaveLength(4);
    expect(res.rejected.map((r) => r.reason)).toEqual([
      'Thiếu MSSV',
      'MSSV không tồn tại',
      'Trùng MSSV trong file',
      'Đã có trong kỳ',
    ]);
  });

  it('save xử lý thành công, idempotent, khóa cạnh tranh và các nhánh lỗi', async () => {
    const { useCase, prisma, tx, grid } = createMocks();

    // Replay idempotent (previous tồn tại đúng admin/round)
    prisma.rosterImportEvent.findUnique.mockResolvedValueOnce({
      operationId: 'op-prev',
      adminId: 'a1',
      roundId: 'round-1',
      addedCount: 3,
    });
    expect(await useCase.save('a1', 'round-1', 'op-prev')).toEqual({
      operationId: 'op-prev',
      added: 3,
    });

    // Previous của admin khác -> 409
    prisma.rosterImportEvent.findUnique.mockResolvedValueOnce({
      operationId: 'op-other',
      adminId: 'a2',
      roundId: 'round-1',
      addedCount: 1,
    });
    await expect(useCase.save('a1', 'round-1', 'op-other')).rejects.toThrow(
      ConflictException,
    );

    // Không lấy được khóa Redis -> 409
    grid.acquireSave.mockResolvedValueOnce(false);
    await expect(useCase.save('a1', 'round-1', 'op-lock')).rejects.toThrow(
      ConflictException,
    );

    // Lưới trống / hết hạn / lệch operationId
    grid.snapshot.mockResolvedValueOnce(null);
    grid.hasExpired.mockResolvedValueOnce(true);
    await expect(useCase.save('a1', 'round-1', 'op-exp')).rejects.toThrow(
      GoneException,
    );

    grid.snapshot.mockResolvedValueOnce(null);
    grid.hasExpired.mockResolvedValueOnce(false);
    await expect(useCase.save('a1', 'round-1', 'op-empty')).rejects.toThrow(
      UnprocessableEntityException,
    );

    grid.snapshot.mockResolvedValueOnce({
      operationId: 'op-other-id',
      rows: [{ studentId: 'u1', studentCode: 'SV001', note: '' }],
    });
    await expect(useCase.save('a1', 'round-1', 'op-mismatch')).rejects.toThrow(
      ConflictException,
    );

    // Trong transaction: kỳ đóng / SV không hợp lệ / trùng trong kỳ
    const validSnap = {
      operationId: 'op-ok',
      rows: [{ studentId: 'u1', studentCode: 'SV001', note: 'ghi chú' }],
    };
    grid.snapshot.mockResolvedValue(validSnap);
    tx.examRound.findUnique.mockResolvedValueOnce(closedRound);
    await expect(useCase.save('a1', 'round-1', 'op-ok')).rejects.toThrow(
      ConflictException,
    );

    tx.user.count.mockResolvedValueOnce(0);
    await expect(useCase.save('a1', 'round-1', 'op-ok')).rejects.toThrow(
      ConflictException,
    );

    tx.examRoundParticipant.count.mockResolvedValueOnce(1);
    await expect(useCase.save('a1', 'round-1', 'op-ok')).rejects.toThrow(
      ConflictException,
    );

    // Happy path
    const saved = await useCase.save('a1', 'round-1', 'op-ok');
    expect(saved).toEqual({ operationId: 'op-ok', added: 1 });
    expect(tx.examRoundParticipant.createMany).toHaveBeenCalledTimes(1);
    expect(tx.rosterImportEvent.create).toHaveBeenCalledTimes(1);
    expect(grid.releaseSave).toHaveBeenCalled();
  });
});
