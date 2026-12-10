import { describe, it, expect, vi, beforeEach } from 'vitest';
import { TestSessionController } from './test-session.controller';
import { UserRole } from '../../auth/domain/enums/user-role.enum';
import {
  SessionStatus,
  StoppingReason,
} from '../domain/entities/test-session.entity';
import type { JwtPayload } from '../../../shared/decorators/current-user.decorator';

describe('TestSessionController', () => {
  let controller: TestSessionController;
  let submitResponseUseCase: any;
  let sessionCleanupService: any;
  let sessionRepository: any;

  const studentUser: JwtPayload = {
    sub: 'student-1',
    email: 'student@test.com',
    role: UserRole.STUDENT,
  };

  beforeEach(() => {
    submitResponseUseCase = {
      execute: vi.fn(),
    };
    sessionCleanupService = {
      cleanupIfExpired: vi.fn().mockResolvedValue({ isExpired: false }),
    };
    sessionRepository = {
      findById: vi.fn(),
    };

    controller = new TestSessionController(
      { execute: vi.fn() } as any,
      submitResponseUseCase,
      { execute: vi.fn() } as any,
      { execute: vi.fn() } as any,
      { execute: vi.fn() } as any,
      { execute: vi.fn() } as any,
      { execute: vi.fn() } as any,
      sessionCleanupService,
      { get: vi.fn().mockReturnValue(25) } as any,
      sessionRepository,
      { pickNextSkill: vi.fn(), selectNextItem: vi.fn() } as any,
      { getState: vi.fn(), setState: vi.fn(), deleteState: vi.fn() } as any,
      { findById: vi.fn(), findForCAT: vi.fn() } as any,
    );
  });

  describe('POST /sessions/:id/responses', () => {
    it.each([
      {
        sessionStatus: SessionStatus.IN_PROGRESS,
        shouldStop: false,
        stoppingReason: undefined,
      },
      {
        sessionStatus: SessionStatus.COMPLETED,
        shouldStop: true,
        stoppingReason: StoppingReason.SE_THRESHOLD,
      },
      {
        sessionStatus: SessionStatus.ABANDONED,
        shouldStop: true,
        stoppingReason: StoppingReason.TIMEOUT,
      },
    ])(
      'trả kèm sessionStatus = $sessionStatus',
      async ({ sessionStatus, shouldStop, stoppingReason }) => {
        sessionRepository.findById.mockResolvedValue({
          id: 'session-1',
          studentId: studentUser.sub,
          status: SessionStatus.IN_PROGRESS,
        });
        submitResponseUseCase.execute.mockResolvedValue({
          isCorrect: true,
          thetaAfter: 0.4,
          seAfter: 0.5,
          shouldStop,
          stoppingReason,
          sessionStatus,
        });

        const res = await controller.submitResponse(
          'session-1',
          { itemId: 'item-1', response: 'A' },
          studentUser,
        );

        expect(res).toEqual({
          accepted: true,
          shouldStop,
          stoppingReason,
          sessionStatus,
        });
      },
    );
  });

  describe('GET /sessions/:id/next-item', () => {
    it('trả kèm sessionStatus khi phiên đã ABANDONED trước đó', async () => {
      sessionRepository.findById.mockResolvedValue({
        id: 'session-1',
        studentId: studentUser.sub,
        status: SessionStatus.ABANDONED,
        stoppingReason: StoppingReason.TIMEOUT,
      });

      const res = await controller.getNextItem('session-1', studentUser);

      expect(res).toEqual({
        kind: 'finished',
        reason: StoppingReason.TIMEOUT,
        sessionId: 'session-1',
        sessionStatus: SessionStatus.ABANDONED,
      });
      expect(sessionCleanupService.cleanupIfExpired).not.toHaveBeenCalled();
    });

    it('trả kèm sessionStatus = ABANDONED khi cleanupIfExpired trả isExpired: true, status: ABANDONED', async () => {
      const session = {
        id: 'session-1',
        studentId: studentUser.sub,
        status: SessionStatus.IN_PROGRESS,
        expiresAt: new Date(Date.now() - 120_000),
        responses: [],
      };
      sessionRepository.findById.mockResolvedValue(session);
      sessionCleanupService.cleanupIfExpired.mockResolvedValue({
        isExpired: true,
        status: SessionStatus.ABANDONED,
        stoppingReason: StoppingReason.TIMEOUT,
      });

      const res = await controller.getNextItem('session-1', studentUser);

      expect(sessionCleanupService.cleanupIfExpired).toHaveBeenCalledWith(
        session,
      );
      expect(res).toEqual({
        kind: 'finished',
        reason: StoppingReason.TIMEOUT,
        sessionId: 'session-1',
        sessionStatus: SessionStatus.ABANDONED,
      });
    });
  });
});
