import { describe, expect, it, vi } from 'vitest';
import { AdminExamRoundsUseCase } from './admin-exam-rounds.use-case';
import { PrismaService } from '../../../../shared/prisma/prisma.service';

const dto = {
  name: ' Kỳ thi ',
  opensAt: '2026-10-24T01:00:00Z',
  closesAt: '2026-10-24T03:00:00Z',
  durationMinutes: 45,
};

describe('AdminExamRoundsUseCase', () => {
  it('creates a draft using the authenticated creator and schema fields', async () => {
    const create = vi.fn().mockResolvedValue({ id: 'round' });
    const service = new AdminExamRoundsUseCase({
      examRound: { create },
    } as unknown as PrismaService);
    await expect(service.create(dto, 'admin')).resolves.toEqual({
      id: 'round',
    });
    expect(create).toHaveBeenCalledWith({
      data: {
        name: 'Kỳ thi',
        opensAt: new Date(dto.opensAt),
        closesAt: new Date(dto.closesAt),
        durationMinutes: 45,
        createdById: 'admin',
      },
    });
  });
  it('rejects invalid time windows and durations longer than the window', async () => {
    const create = vi.fn();
    const service = new AdminExamRoundsUseCase({
      examRound: { create },
    } as unknown as PrismaService);
    await expect(
      service.create({ ...dto, closesAt: dto.opensAt }, 'admin'),
    ).rejects.toThrow();
    await expect(
      service.create({ ...dto, durationMinutes: 180 }, 'admin'),
    ).rejects.toThrow();
    await expect(
      service.create({ ...dto, name: '   ' }, 'admin'),
    ).rejects.toThrow();
    expect(create).not.toHaveBeenCalled();
  });
  it('returns real participant counts and derives effective status', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-24T02:00:00Z'));
    try {
      const findMany = vi.fn().mockResolvedValue([
        {
          id: '1',
          status: 'SCHEDULED',
          opensAt: new Date(dto.opensAt),
          closesAt: new Date(dto.closesAt),
          _count: { participants: 3 },
        },
        {
          id: '2',
          status: 'DRAFT',
          opensAt: new Date(dto.opensAt),
          closesAt: new Date(dto.closesAt),
          _count: { participants: 0 },
        },
      ]);
      const service = new AdminExamRoundsUseCase({
        examRound: { findMany },
      } as unknown as PrismaService);
      expect(await service.list()).toMatchObject([
        { effectiveStatus: 'OPEN', participantCount: 3 },
        { effectiveStatus: 'DRAFT', participantCount: 0 },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });
  it('marks a scheduled round closed at the exact closing instant', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(dto.closesAt));
    try {
      const findMany = vi.fn().mockResolvedValue([
        {
          id: '1',
          status: 'SCHEDULED',
          opensAt: new Date(dto.opensAt),
          closesAt: new Date(dto.closesAt),
          _count: { participants: 1 },
        },
      ]);
      const service = new AdminExamRoundsUseCase({
        examRound: { findMany },
      } as unknown as PrismaService);
      expect(await service.list()).toMatchObject([
        { effectiveStatus: 'CLOSED' },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  describe('addParticipant', () => {
    const buildTx = (overrides: Record<string, unknown> = {}) => {
      const tx = {
        $queryRaw: vi.fn().mockResolvedValue([]),
        examRound: {
          findUnique: vi.fn().mockResolvedValue({
            id: 'round-1',
            status: 'DRAFT',
            opensAt: new Date('2026-12-20T01:00:00Z'),
            closesAt: new Date('2026-12-20T03:00:00Z'),
          }),
        },
        studentProfile: {
          findFirst: vi.fn().mockResolvedValue({
            userId: 'student-1',
            studentCode: '22110001',
            user: { fullName: 'Nguyễn Văn A' },
          }),
        },
        examRoundParticipant: {
          findUnique: vi.fn().mockResolvedValue(null),
          create: vi.fn().mockResolvedValue({
            roundId: 'round-1',
            studentId: 'student-1',
            note: 'Bổ sung',
            addedAt: new Date('2026-12-10T10:00:00Z'),
          }),
        },
        ...overrides,
      };
      const prisma = {
        $transaction: vi.fn((cb: (client: typeof tx) => unknown) => cb(tx)),
      } as unknown as PrismaService;
      return { tx, service: new AdminExamRoundsUseCase(prisma) };
    };

    it('adds a student by studentCode into an editable round', async () => {
      const { tx, service } = buildTx();
      const result = await service.addParticipant('round-1', {
        studentCode: ' 22110001 ',
        note: ' Bổ sung ',
      });
      expect(tx.examRoundParticipant.create).toHaveBeenCalledWith({
        data: {
          roundId: 'round-1',
          studentId: 'student-1',
          note: 'Bổ sung',
        },
      });
      expect(result).toEqual({
        studentId: 'student-1',
        studentCode: '22110001',
        fullName: 'Nguyễn Văn A',
        note: 'Bổ sung',
        addedAt: new Date('2026-12-10T10:00:00Z'),
      });
    });

    it('rejects blank studentCode', async () => {
      const { service } = buildTx();
      await expect(
        service.addParticipant('round-1', { studentCode: '   ' }),
      ).rejects.toThrow('MSSV không được để trống');
    });

    it('rejects when round is closed', async () => {
      const { service } = buildTx({
        examRound: {
          findUnique: vi.fn().mockResolvedValue({
            id: 'round-1',
            status: 'CLOSED',
            opensAt: new Date('2026-12-20T01:00:00Z'),
            closesAt: new Date('2026-12-20T03:00:00Z'),
          }),
        },
      });
      await expect(
        service.addParticipant('round-1', { studentCode: '22110001' }),
      ).rejects.toThrow('Không thể thêm thí sinh vào kỳ đã đóng');
    });

    it('rejects when studentCode does not match any STUDENT', async () => {
      const { service } = buildTx({
        studentProfile: { findFirst: vi.fn().mockResolvedValue(null) },
      });
      await expect(
        service.addParticipant('round-1', { studentCode: '99999999' }),
      ).rejects.toThrow('Không tìm thấy sinh viên với MSSV này');
    });

    it('rejects when student is already in the round', async () => {
      const { service } = buildTx({
        examRoundParticipant: {
          findUnique: vi
            .fn()
            .mockResolvedValue({ roundId: 'round-1', studentId: 'student-1' }),
          create: vi.fn(),
        },
      });
      await expect(
        service.addParticipant('round-1', { studentCode: '22110001' }),
      ).rejects.toThrow('Sinh viên đã có trong danh sách kỳ thi');
    });
  });

  describe('addParticipantsBulk', () => {
    const buildBulkTx = (overrides: Record<string, unknown> = {}) => {
      const tx = {
        $queryRaw: vi.fn().mockResolvedValue([]),
        examRound: {
          findUnique: vi.fn().mockResolvedValue({
            id: 'round-1',
            status: 'DRAFT',
            opensAt: new Date('2026-12-20T01:00:00Z'),
            closesAt: new Date('2026-12-20T03:00:00Z'),
          }),
        },
        studentProfile: {
          findMany: vi.fn().mockResolvedValue([
            {
              userId: 'student-1',
              studentCode: 'SV001',
              user: { fullName: 'Nguyễn Văn A' },
            },
            {
              userId: 'student-2',
              studentCode: 'SV002',
              user: { fullName: 'Trần Thị B' },
            },
          ]),
        },
        examRoundParticipant: {
          findMany: vi.fn().mockResolvedValue([{ studentId: 'student-1' }]),
          createMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
        ...overrides,
      };
      const prisma = {
        $transaction: vi.fn((cb: (client: typeof tx) => unknown) => cb(tx)),
      } as unknown as PrismaService;
      return { tx, service: new AdminExamRoundsUseCase(prisma) };
    };

    it('adds valid new codes in one transaction, deduplicates input, and reports alreadyInRound & notFound', async () => {
      const { tx, service } = buildBulkTx();
      const result = await service.addParticipantsBulk('round-1', {
        studentCodes: [' SV002 ', 'SV001', 'SV002', '  ', 'SV999'],
        note: ' Bổ sung ',
      });

      expect(tx.studentProfile.findMany).toHaveBeenCalledWith({
        where: {
          studentCode: { in: ['SV002', 'SV001', 'SV999'] },
          user: { role: 'STUDENT' },
        },
        select: {
          userId: true,
          studentCode: true,
          user: { select: { fullName: true } },
        },
      });
      expect(tx.examRoundParticipant.createMany).toHaveBeenCalledTimes(1);
      expect(tx.examRoundParticipant.createMany).toHaveBeenCalledWith({
        data: [
          {
            roundId: 'round-1',
            studentId: 'student-2',
            note: 'Bổ sung',
            addedAt: expect.any(Date),
          },
        ],
      });
      expect(result).toEqual({
        added: [
          {
            studentId: 'student-2',
            studentCode: 'SV002',
            fullName: 'Trần Thị B',
            note: 'Bổ sung',
            addedAt: expect.any(Date),
          },
        ],
        alreadyInRound: [{ studentCode: 'SV001', fullName: 'Nguyễn Văn A' }],
        notFound: ['SV999'],
      });
    });

    it('does not call createMany when no codes can be added', async () => {
      const { tx, service } = buildBulkTx({
        studentProfile: {
          findMany: vi.fn().mockResolvedValue([
            {
              userId: 'student-1',
              studentCode: 'SV001',
              user: { fullName: 'Nguyễn Văn A' },
            },
          ]),
        },
      });
      const result = await service.addParticipantsBulk('round-1', {
        studentCodes: ['SV001', 'SV999'],
      });
      expect(tx.examRoundParticipant.createMany).not.toHaveBeenCalled();
      expect(result).toEqual({
        added: [],
        alreadyInRound: [{ studentCode: 'SV001', fullName: 'Nguyễn Văn A' }],
        notFound: ['SV999'],
      });
    });

    it('rejects when studentCodes contains only whitespace entries', async () => {
      const { service } = buildBulkTx();
      await expect(
        service.addParticipantsBulk('round-1', { studentCodes: ['   ', '\t'] }),
      ).rejects.toThrow('Danh sách MSSV không được để trống');
    });

    it('rejects when round is closed', async () => {
      const { service } = buildBulkTx({
        examRound: {
          findUnique: vi.fn().mockResolvedValue({
            id: 'round-1',
            status: 'CLOSED',
            opensAt: new Date('2026-12-20T01:00:00Z'),
            closesAt: new Date('2026-12-20T03:00:00Z'),
          }),
        },
      });
      await expect(
        service.addParticipantsBulk('round-1', { studentCodes: ['SV001'] }),
      ).rejects.toThrow('Không thể thêm thí sinh vào kỳ đã đóng');
    });

    it('rejects when round is not found', async () => {
      const { service } = buildBulkTx({
        examRound: { findUnique: vi.fn().mockResolvedValue(null) },
      });
      await expect(
        service.addParticipantsBulk('round-1', { studentCodes: ['SV001'] }),
      ).rejects.toThrow('Không tìm thấy kỳ thi');
    });
  });
});
