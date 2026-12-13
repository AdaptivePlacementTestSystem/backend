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
  let computeResultUseCase: any;
  let catEngineService: any;
  let cacheService: any;
  let itemRepository: any;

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
    computeResultUseCase = { execute: vi.fn() };
    catEngineService = { pickNextSkill: vi.fn(), selectNextItem: vi.fn() };
    // Mô phỏng Redis trong bộ nhớ: state + khóa SET NX (P1).
    const states = new Map<string, any>();
    const locks = new Map<string, string>();
    cacheService = {
      getState: vi.fn(async (id: string) => states.get(id) ?? null),
      setState: vi.fn(async (id: string, st: any) => {
        states.set(id, st);
      }),
      deleteState: vi.fn(async (id: string) => {
        states.delete(id);
      }),
      acquireNextItemLock: vi.fn(async (id: string) => {
        if (locks.has(id)) return null;
        const token = `tok-${Math.random()}`;
        locks.set(id, token);
        return token;
      }),
      releaseNextItemLock: vi.fn(async (id: string, token: string) => {
        if (locks.get(id) === token) locks.delete(id);
      }),
    };
    itemRepository = { findById: vi.fn(), findForCAT: vi.fn() };

    controller = new TestSessionController(
      { execute: vi.fn() } as any,
      submitResponseUseCase,
      { execute: vi.fn() } as any,
      { execute: vi.fn() } as any,
      { execute: vi.fn() } as any,
      { execute: vi.fn() } as any,
      computeResultUseCase,
      sessionCleanupService,
      { get: vi.fn().mockReturnValue(25) } as any,
      sessionRepository,
      catEngineService,
      cacheService,
      itemRepository,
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

    describe('kỹ năng đến lượt hết câu (Q4, 11/12/2026)', () => {
      const inProgress = () => ({
        id: 'session-1',
        studentId: studentUser.sub,
        status: SessionStatus.IN_PROGRESS,
        expiresAt: new Date(Date.now() + 600_000),
        responses: [],
      });
      const grammarItem = {
        id: 'item-g1',
        content: 'Q',
        options: { A: 'a', B: 'b', C: 'c', D: 'd' },
        skill: 'GRAMMAR',
        cefrTarget: 'A2',
      };

      it('chuyển sang kỹ năng còn lại khi kỹ năng đến lượt không còn câu', async () => {
        sessionRepository.findById.mockResolvedValue(inProgress());
        catEngineService.pickNextSkill.mockReturnValue('VOCABULARY');
        itemRepository.findForCAT
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([grammarItem]);
        catEngineService.selectNextItem.mockImplementation(
          (c: unknown[]) => c[0] ?? null,
        );

        const res = await controller.getNextItem('session-1', studentUser);

        expect(itemRepository.findForCAT).toHaveBeenNthCalledWith(
          1,
          'VOCABULARY',
          expect.anything(),
          expect.anything(),
          expect.anything(),
          expect.anything(),
          expect.anything(),
        );
        expect(itemRepository.findForCAT).toHaveBeenNthCalledWith(
          2,
          'GRAMMAR',
          expect.anything(),
          expect.anything(),
          expect.anything(),
          expect.anything(),
          expect.anything(),
        );
        expect(res).toMatchObject({ kind: 'item', item: { id: 'item-g1' } });
        expect(cacheService.setState).toHaveBeenCalledWith(
          'session-1',
          expect.objectContaining({
            state: 'WAITING_FOR_ANSWER',
            currentItemId: 'item-g1',
            lastSkillPicked: 'GRAMMAR',
          }),
        );
        expect(computeResultUseCase.execute).not.toHaveBeenCalled();
      });

      it('chỉ kết thúc ITEM_BANK_BOUNDARY khi cả hai kỹ năng đều hết câu', async () => {
        sessionRepository.findById.mockResolvedValue(inProgress());
        catEngineService.pickNextSkill.mockReturnValue('GRAMMAR');
        itemRepository.findForCAT.mockResolvedValue([]);
        catEngineService.selectNextItem.mockReturnValue(null);

        const res = await controller.getNextItem('session-1', studentUser);

        expect(itemRepository.findForCAT).toHaveBeenCalledTimes(2);
        expect(computeResultUseCase.execute).toHaveBeenCalledWith(
          'session-1',
          expect.any(Number),
          expect.any(Number),
          StoppingReason.ITEM_BANK_BOUNDARY,
        );
        expect(res).toMatchObject({
          kind: 'finished',
          reason: 'ITEM_BANK_BOUNDARY',
          sessionStatus: SessionStatus.COMPLETED,
        });
      });
    });

    it('P1: hai request next-item đồng thời nhận cùng một câu (khóa nguyên tử)', async () => {
      sessionRepository.findById.mockResolvedValue({
        id: 'session-1',
        studentId: studentUser.sub,
        status: SessionStatus.IN_PROGRESS,
        expiresAt: new Date(Date.now() + 600_000),
        responses: [],
      });
      const items = ['item-a', 'item-b'].map((id) => ({
        id,
        content: 'Q',
        options: { A: 'a', B: 'b', C: 'c', D: 'd' },
        skill: 'VOCABULARY',
        cefrTarget: 'A2',
      }));
      catEngineService.pickNextSkill.mockReturnValue('VOCABULARY');
      // Không có khóa, mỗi lần chọn sẽ ra câu khác nhau.
      let pick = 0;
      catEngineService.selectNextItem.mockImplementation(
        (c: any[]) => c[pick++ % c.length],
      );
      itemRepository.findForCAT.mockImplementation(async () => {
        await new Promise((r) => setTimeout(r, 20));
        return items;
      });
      itemRepository.findById.mockImplementation(
        async (id: string) => items.find((i) => i.id === id) ?? null,
      );

      const [r1, r2] = await Promise.all([
        controller.getNextItem('session-1', studentUser),
        controller.getNextItem('session-1', studentUser),
      ]);

      expect(r1).toMatchObject({ kind: 'item' });
      expect((r1 as any).item.id).toBe((r2 as any).item.id);
      expect(itemRepository.findForCAT).toHaveBeenCalledTimes(1);
      expect(cacheService.releaseNextItemLock).toHaveBeenCalledTimes(1);
    });
  });
});
