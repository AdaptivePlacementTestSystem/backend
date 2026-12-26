import { BadRequestException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { ListRoundParticipantsUseCase } from './list-round-participants.use-case';

function createMocks() {
  const tx = {
    examRound: { findUnique: vi.fn().mockResolvedValue({ id: 'r1' }) },
    $queryRaw: vi.fn(),
  };
  const prisma = {
    $transaction: vi.fn((fn: (client: typeof tx) => unknown) => fn(tx)),
  };
  return {
    useCase: new ListRoundParticipantsUseCase(prisma as never),
    tx,
    prisma,
  };
}

describe('ListRoundParticipantsUseCase', () => {
  it('trả về danh sách thí sinh phân trang kèm tổng hợp trạng thái', async () => {
    const { useCase, tx } = createMocks();
    tx.$queryRaw
      .mockResolvedValueOnce([
        {
          studentId: 's1',
          studentCode: 'SV001',
          fullName: 'Nguyen Van A',
          note: null,
          status: 'COMPLETED',
          sessionId: 'sess-1',
          startedAt: new Date('2026-11-01T01:00:00Z'),
          completedAt: new Date('2026-11-01T01:20:00Z'),
          expiresAt: new Date('2026-11-01T01:45:00Z'),
          overdue: false,
          thetaFinal: 0.42,
          cefrLevel: 'B1',
        },
      ])
      .mockResolvedValueOnce([{ total: 1 }])
      .mockResolvedValueOnce([
        { notStarted: 0, inProgress: 0, completed: 1, abandoned: 0 },
      ]);

    const res = await useCase.execute('r1', {
      page: 1,
      pageSize: 20,
      q: 'SV001',
      status: 'COMPLETED' as never,
    });
    expect(res.total).toBe(1);
    expect(res.data).toHaveLength(1);
    expect(res.summary.completed).toBe(1);
  });

  it('ném lỗi khi trang không hợp lệ hoặc kỳ thi không tồn tại', async () => {
    const { useCase, tx } = createMocks();
    await expect(
      useCase.execute('r1', {
        page: Number.MAX_SAFE_INTEGER,
        pageSize: 20,
      }),
    ).rejects.toThrow(BadRequestException);

    tx.examRound.findUnique.mockResolvedValueOnce(null);
    await expect(useCase.execute('missing', {})).rejects.toThrow(
      NotFoundException,
    );
  });

  it('xuất CSV (chống công thức injection) và XLSX, kiểm tra bộ lọc xuất', async () => {
    const { useCase, tx } = createMocks();

    await expect(useCase.export('r1', { format: 'pdf' })).rejects.toThrow(
      BadRequestException,
    );
    await expect(useCase.export('r1', { status: 'INVALID' })).rejects.toThrow(
      BadRequestException,
    );
    await expect(
      useCase.export('r1', { studentIds: 'not-a-uuid' }),
    ).rejects.toThrow(BadRequestException);

    tx.examRound.findUnique.mockResolvedValueOnce(null);
    await expect(useCase.export('missing', {})).rejects.toThrow(
      NotFoundException,
    );

    const sampleRows = [
      {
        studentId: '11111111-1111-4111-8111-111111111111',
        studentCode: 'SV001',
        fullName: '=HYPERLINK("bad")',
        note: null,
        status: 'COMPLETED',
        sessionId: 'sess-1',
        startedAt: new Date('2026-11-01T01:00:00Z'),
        completedAt: new Date('2026-11-01T01:20:00Z'),
        expiresAt: null,
        overdue: false,
        thetaFinal: 0.5,
        cefrLevel: 'B1',
      },
    ];
    tx.$queryRaw.mockResolvedValueOnce(sampleRows);
    const csv = await useCase.export('r1', {
      format: 'csv',
      q: 'SV',
      status: 'COMPLETED',
      studentIds: '11111111-1111-4111-8111-111111111111',
    });
    expect(csv.filename).toMatch(
      /^ket-qua-thi-sinh-.+-hoan-thanh-\d{8}-\d{4}\.csv$/,
    );
    expect(csv.data.toString('utf8')).toContain("'=HYPERLINK");

    tx.$queryRaw.mockResolvedValueOnce(sampleRows);
    const xlsx = await useCase.export('r1', { format: 'xlsx' });
    expect(xlsx.filename).toMatch(/^ket-qua-thi-sinh-.+-\d{8}-\d{4}\.xlsx$/);
    expect(xlsx.data.byteLength).toBeGreaterThan(0);
  });
});
