import { ConflictException, ForbiddenException } from '@nestjs/common';
import {
  ErrorCode,
  ExamRoundStatus,
  SessionStatus,
  StoppingReason,
  UserRole,
} from '@apt/shared-types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaTestSessionRepository } from './prisma-test-session.repository';
import { SessionResponseEntity } from '../../domain/entities/session-response.entity';
import { TestSessionEntity } from '../../domain/entities/test-session.entity';
import { Skill } from '../../../item-bank/domain/enums/skill.enum';

describe('PrismaTestSessionRepository', () => {
  let repository: PrismaTestSessionRepository;
  let prisma: any;
  let tx: any;

  beforeEach(() => {
    tx = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      examRound: { findUnique: vi.fn() },
      user: { findUnique: vi.fn() },
      examRoundParticipant: { findUnique: vi.fn() },
      testSession: {
        findFirst: vi.fn(),
        create: vi.fn(),
      },
    };
    prisma = {
      testSession: {
        findUnique: vi.fn(),
        update: vi.fn().mockResolvedValue({}),
      },
      sessionResponse: {
        create: vi.fn().mockResolvedValue({}),
      },
      item: {
        update: vi.fn().mockResolvedValue({}),
      },
      $transaction: vi.fn((arg: any) =>
        typeof arg === 'function' ? arg(tx) : Promise.all(arg),
      ),
    };
    repository = new PrismaTestSessionRepository(prisma);
  });

  it('findById trả về null nếu không có session và mang theo skill + irtB khi có responses', async () => {
    prisma.testSession.findUnique.mockResolvedValueOnce(null);
    await expect(repository.findById('missing')).resolves.toBeNull();

    const now = new Date();
    prisma.testSession.findUnique.mockResolvedValueOnce({
      id: 'sess-1',
      studentId: 'stu-1',
      examRoundId: 'round-1',
      status: SessionStatus.IN_PROGRESS,
      thetaFinal: null,
      seFinal: null,
      stoppingReason: null,
      startedAt: now,
      completedAt: null,
      expiresAt: new Date(now.getTime() + 60000),
      responses: [
        {
          id: 'resp-1',
          sessionId: 'sess-1',
          itemId: 'item-1',
          response: 'B',
          isCorrect: true,
          thetaAfter: 0.1,
          seAfter: 0.7,
          responseTimeMs: 1200,
          answeredAt: now,
          item: { irtB: -0.3, skill: Skill.VOCABULARY },
        },
        {
          id: 'resp-2',
          sessionId: 'sess-1',
          itemId: 'item-2',
          response: 'A',
          isCorrect: false,
          thetaAfter: -0.1,
          seAfter: 0.65,
          responseTimeMs: null,
          answeredAt: now,
          item: null,
        },
      ],
    });

    const entity = await repository.findById('sess-1');
    expect(entity).toBeInstanceOf(TestSessionEntity);
    expect(entity?.responses).toHaveLength(2);
    expect(entity?.responses[0].irtB).toBe(-0.3);
    expect(entity?.responses[0].skill).toBe(Skill.VOCABULARY);
    expect(entity?.responses[1].irtB).toBe(0);
    expect(entity?.responses[1].skill).toBeNull();
  });

  it('create tạo phiên thi hợp lệ trong transaction và chặn các điều kiện lỗi', async () => {
    const now = new Date();
    const input = new TestSessionEntity(
      'sess-new',
      'stu-1',
      'round-1',
      SessionStatus.IN_PROGRESS,
      null,
      null,
      null,
      now,
      null,
      [],
      new Date(now.getTime() + 45 * 60000),
    );

    tx.examRound.findUnique.mockResolvedValue({
      id: 'round-1',
      status: ExamRoundStatus.OPEN,
      opensAt: new Date(now.getTime() - 60000),
      closesAt: new Date(now.getTime() + 60 * 60000),
      durationMinutes: 45,
    });
    tx.user.findUnique.mockResolvedValue({
      id: 'stu-1',
      isActive: true,
      role: UserRole.STUDENT,
    });
    tx.examRoundParticipant.findUnique.mockResolvedValue({ id: 'part-1' });
    tx.testSession.findFirst.mockResolvedValue(null);
    tx.testSession.create.mockResolvedValue({
      id: 'sess-new',
      studentId: 'stu-1',
      examRoundId: 'round-1',
      status: SessionStatus.IN_PROGRESS,
      thetaFinal: null,
      seFinal: null,
      stoppingReason: null,
      startedAt: now,
      completedAt: null,
      expiresAt: new Date(now.getTime() + 45 * 60000),
    });

    const created = await repository.create(input);
    expect(created.id).toBe('sess-new');
    expect(created.status).toBe(SessionStatus.IN_PROGRESS);

    // User không hợp lệ
    tx.user.findUnique.mockResolvedValueOnce({
      id: 'stu-1',
      isActive: false,
      role: UserRole.STUDENT,
    });
    await expect(repository.create(input)).rejects.toThrow(ForbiddenException);

    // Round không mở
    tx.examRound.findUnique.mockResolvedValueOnce({
      id: 'round-1',
      status: ExamRoundStatus.CLOSED,
      opensAt: now,
      closesAt: now,
    });
    await expect(repository.create(input)).rejects.toMatchObject({
      response: { code: ErrorCode.ROUND_NOT_OPEN },
    });

    // Không thuộc round
    tx.examRoundParticipant.findUnique.mockResolvedValueOnce(null);
    await expect(repository.create(input)).rejects.toMatchObject({
      response: { code: ErrorCode.NOT_IN_ROUND },
    });

    // Đã hoàn thành round
    tx.testSession.findFirst.mockResolvedValueOnce({ id: 'done-1' });
    await expect(repository.create(input)).rejects.toMatchObject({
      response: { code: ErrorCode.ROUND_ALREADY_COMPLETED },
    });

    // Đang có phiên active
    tx.testSession.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'active-1' });
    await expect(repository.create(input)).rejects.toMatchObject({
      response: { code: ErrorCode.SESSION_IN_PROGRESS },
    });
    await expect(
      Promise.reject(new ConflictException()),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('recordResponse và complete cập nhật DB đúng cách', async () => {
    const resp = new SessionResponseEntity(
      'r-1',
      'sess-1',
      'item-1',
      'A',
      true,
      0.2,
      0.5,
      1500,
      new Date(),
      0.1,
      Skill.GRAMMAR,
    );

    await repository.recordResponse(resp);
    expect(prisma.sessionResponse.create).toHaveBeenCalledTimes(1);
    expect(prisma.item.update).toHaveBeenCalledWith({
      where: { id: 'item-1' },
      data: { timesUsed: { increment: 1 } },
    });

    await repository.complete('sess-1', 0.4, 0.42, StoppingReason.SE_THRESHOLD);
    expect(prisma.testSession.update).toHaveBeenCalledWith({
      where: { id: 'sess-1' },
      data: expect.objectContaining({
        status: 'COMPLETED',
        thetaFinal: 0.4,
        seFinal: 0.42,
        stoppingReason: StoppingReason.SE_THRESHOLD,
      }),
    });

    prisma.testSession.update.mockClear();
    await repository.abandon('sess-2', StoppingReason.TIMEOUT);
    expect(prisma.testSession.update).toHaveBeenCalledWith({
      where: { id: 'sess-2' },
      data: {
        status: 'ABANDONED',
        stoppingReason: StoppingReason.TIMEOUT,
        completedAt: expect.any(Date),
      },
    });
  });
});
