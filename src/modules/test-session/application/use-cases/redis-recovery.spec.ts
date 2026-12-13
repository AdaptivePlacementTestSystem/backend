import { ConfigService } from '@nestjs/config';
import { CEFRLevel, ItemStatus } from '@apt/shared-types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CatEngineService } from '../../../cat-engine/application/services/cat-engine.service';
import { CheckStoppingCriterionUseCase } from '../../../cat-engine/application/use-cases/check-stopping-criterion.use-case';
import { ComputeEapUseCase } from '../../../cat-engine/application/use-cases/compute-eap.use-case';
import { PickNextSkillUseCase } from '../../../cat-engine/application/use-cases/pick-next-skill.use-case';
import { SelectNextItemUseCase } from '../../../cat-engine/application/use-cases/select-next-item.use-case';
import { UserRole } from '../../../auth/domain/enums/user-role.enum';
import { ItemEntity } from '../../../item-bank/domain/entities/item.entity';
import { Skill } from '../../../item-bank/domain/enums/skill.enum';
import { SessionResponseEntity } from '../../domain/entities/session-response.entity';
import { TestSessionEntity } from '../../domain/entities/test-session.entity';
import { SessionCacheState } from '../../infrastructure/cache/redis-session-cache.service';
import { TestSessionController } from '../../presentation/test-session.controller';
import { SessionCleanupService } from '../services/session-cleanup.service';
import { GetCurrentRoundSessionUseCase } from './get-current-round-session.use-case';
import { ResumeSessionUseCase } from './resume-session.use-case';
import { StartSessionUseCase } from './start-session.use-case';
import { SubmitResponseUseCase } from './submit-response.use-case';

describe('CAT Session Redis Restart / FLUSHALL Recovery Orchestration', () => {
  const studentId = 'student-recovery-1';
  const roundId = 'round-recovery-1';

  let redisMap: Map<string, SessionCacheState>;
  let sessionsDb: Map<string, TestSessionEntity>;
  let itemsDb: ItemEntity[];
  let configService: ConfigService;
  let cacheService: any;
  let sessionRepository: any;
  let itemRepository: any;
  let prisma: any;
  let catEngineService: CatEngineService;
  let computeResultUseCase: any;
  let cleanupService: SessionCleanupService;
  let startSessionUseCase: StartSessionUseCase;
  let submitResponseUseCase: SubmitResponseUseCase;
  let resumeSessionUseCase: ResumeSessionUseCase;
  let getCurrentRoundSessionUseCase: GetCurrentRoundSessionUseCase;
  let controller: TestSessionController;

  const makeItem = (id: string, skill: Skill, irtB: number) =>
    new ItemEntity(
      id,
      `Question ${id}`,
      { A: 'A', B: 'B', C: 'C', D: 'D' },
      'B',
      skill,
      CEFRLevel.B1,
      irtB,
      1.0,
      0.25,
      ItemStatus.FINAL_APPROVED,
    );

  beforeEach(() => {
    redisMap = new Map();
    sessionsDb = new Map();
    itemsDb = [
      makeItem('v-1', Skill.VOCABULARY, -0.5),
      makeItem('v-2', Skill.VOCABULARY, 0.0),
      makeItem('v-3', Skill.VOCABULARY, 0.4),
      makeItem('g-1', Skill.GRAMMAR, -0.4),
      makeItem('g-2', Skill.GRAMMAR, 0.1),
      makeItem('g-3', Skill.GRAMMAR, 0.5),
    ];

    configService = new ConfigService({
      cat: {
        thetaInit: -0.5,
        priorMean: 0.0,
        priorVariance: 1.0,
        quadraturePoints: 41,
        maxItems: 25,
        seThreshold: 0.45,
        seMediumThreshold: 0.6,
        outlierThetaMin: -2.5,
        outlierThetaMax: 1.5,
        outlierMinItems: 8,
        outlierSeDelta: 0.01,
        boundaryMinItems: 8,
        itemBMin: -4.0,
        itemBMax: 4.0,
        sessionGraceSeconds: 60,
        topNItems: 5,
      },
    });

    cacheService = {
      getState: vi.fn(async (sid: string) => redisMap.get(sid) ?? null),
      setState: vi.fn(async (sid: string, state: SessionCacheState) => {
        redisMap.set(sid, state);
      }),
      deleteState: vi.fn(async (sid: string) => {
        redisMap.delete(sid);
      }),
      acquireNextItemLock: vi.fn(async () => 'lock-token'),
      releaseNextItemLock: vi.fn(async () => undefined),
    };

    sessionRepository = {
      create: vi.fn(async (s: TestSessionEntity) => {
        sessionsDb.set(s.id, s);
        return s;
      }),
      findById: vi.fn(async (id: string) => {
        const s = sessionsDb.get(id);
        if (!s) return null;
        return new TestSessionEntity(
          s.id,
          s.studentId,
          s.examRoundId,
          s.status,
          s.thetaFinal,
          s.seFinal,
          s.stoppingReason,
          s.startedAt,
          s.completedAt,
          [...s.responses],
          s.expiresAt,
        );
      }),
      recordResponse: vi.fn(async (resp: SessionResponseEntity) => {
        const s = sessionsDb.get(resp.sessionId)!;
        const item = itemsDb.find((i) => i.id === resp.itemId)!;
        s.responses.push(
          new SessionResponseEntity(
            resp.id,
            resp.sessionId,
            resp.itemId,
            resp.response,
            resp.isCorrect,
            resp.thetaAfter,
            resp.seAfter,
            resp.responseTimeMs,
            resp.answeredAt,
            item.irtB,
            item.skill,
          ),
        );
      }),
    };

    itemRepository = {
      findById: vi.fn(
        async (id: string) => itemsDb.find((i) => i.id === id) ?? null,
      ),
      findForCAT: vi.fn(
        async (
          skill: Skill,
          excludeIds: string[],
          theta: number,
          limit: number,
        ) =>
          itemsDb
            .filter((i) => i.skill === skill && !excludeIds.includes(i.id))
            .sort((a, b) => Math.abs(a.irtB - theta) - Math.abs(b.irtB - theta))
            .slice(0, limit),
      ),
    };

    prisma = {
      user: {
        findUnique: vi
          .fn()
          .mockResolvedValue({ id: studentId, isActive: true }),
      },
      examRound: {
        findUnique: vi.fn().mockResolvedValue({ id: roundId }),
      },
      examRoundParticipant: {
        findUnique: vi.fn().mockResolvedValue({
          roundId,
          studentId,
          round: {
            id: roundId,
            status: 'OPEN',
            opensAt: new Date(Date.now() - 60000),
            closesAt: new Date(Date.now() + 60 * 60000),
            durationMinutes: 45,
          },
        }),
      },
      testSession: {
        findFirst: vi.fn(async ({ where }: any) => {
          const all = Array.from(sessionsDb.values()).filter(
            (s) =>
              s.studentId === where.studentId &&
              (!where.examRoundId || s.examRoundId === where.examRoundId) &&
              (!where.status || s.status === where.status),
          );
          const s = all[all.length - 1];
          if (!s) return null;
          return {
            id: s.id,
            studentId: s.studentId,
            examRoundId: s.examRoundId,
            status: s.status,
            thetaFinal: s.thetaFinal,
            seFinal: s.seFinal,
            stoppingReason: s.stoppingReason,
            startedAt: s.startedAt,
            completedAt: s.completedAt,
            expiresAt: s.expiresAt,
            responses: s.responses.map((r) => ({
              id: r.id,
              sessionId: r.sessionId,
              itemId: r.itemId,
              response: r.response,
              isCorrect: r.isCorrect,
              thetaAfter: r.thetaAfter,
              seAfter: r.seAfter,
              responseTimeMs: r.responseTimeMs,
              answeredAt: r.answeredAt,
              item: { skill: r.skill },
            })),
          };
        }),
      },
    };

    catEngineService = new CatEngineService(
      new PickNextSkillUseCase(),
      new SelectNextItemUseCase(),
      new ComputeEapUseCase(configService),
      new CheckStoppingCriterionUseCase(configService),
    );
    computeResultUseCase = { execute: vi.fn().mockResolvedValue(undefined) };
    cleanupService = new SessionCleanupService(
      prisma,
      configService,
      cacheService,
      computeResultUseCase,
    );

    startSessionUseCase = new StartSessionUseCase(
      sessionRepository,
      cacheService,
      prisma,
      configService,
      cleanupService,
    );
    submitResponseUseCase = new SubmitResponseUseCase(
      sessionRepository,
      cacheService,
      catEngineService,
      itemRepository,
      computeResultUseCase,
    );
    resumeSessionUseCase = new ResumeSessionUseCase(
      sessionRepository,
      cacheService,
      cleanupService,
      itemRepository,
      configService,
    );
    getCurrentRoundSessionUseCase = new GetCurrentRoundSessionUseCase(
      prisma,
      configService,
      cacheService,
      cleanupService,
      itemRepository,
    );
    controller = new TestSessionController(
      startSessionUseCase,
      submitResponseUseCase,
      resumeSessionUseCase,
      {} as any,
      {} as any,
      {} as any,
      computeResultUseCase,
      cleanupService,
      configService,
      sessionRepository,
      catEngineService,
      cacheService,
      itemRepository,
    );
  });

  it('bảo toàn theta, se, itemsAdministered và luân phiên VOCABULARY <-> GRAMMAR khi Redis FLUSHALL giữa bài thi', async () => {
    const user = {
      sub: studentId,
      email: 'stu@test.local',
      role: UserRole.STUDENT,
    };

    const { sessionId } = await startSessionUseCase.execute(studentId, roundId);
    expect(redisMap.get(sessionId)?.se).toBe(1.0);

    // Câu 1: getNextItem -> submitResponse
    const q1 = (await controller.getNextItem(sessionId, user)) as any;
    expect(q1.kind).toBe('item');
    const skill1 = q1.item.skill as Skill;
    const sub1 = await submitResponseUseCase.execute({
      sessionId,
      itemId: q1.item.id,
      response: 'B',
    });

    // Câu 2: luân phiên kỹ năng đối lập -> submitResponse
    const q2 = (await controller.getNextItem(sessionId, user)) as any;
    const skill2 = q2.item.skill as Skill;
    expect(skill2).not.toBe(skill1);
    const sub2 = await submitResponseUseCase.execute({
      sessionId,
      itemId: q2.item.id,
      response: 'A',
    });

    // Mô phỏng Redis FLUSHALL / restart giữa bài thi
    redisMap.clear();
    expect(redisMap.size).toBe(0);

    // 1. GetCurrentRoundSessionUseCase khôi phục đầy đủ state
    const roundState = await getCurrentRoundSessionUseCase.execute(
      roundId,
      studentId,
      UserRole.STUDENT,
    );
    expect(roundState.status).toBe('IN_PROGRESS');
    expect(roundState.itemCount).toBe(2);
    expect(redisMap.get(sessionId)).toMatchObject({
      theta: sub2.thetaAfter,
      se: sub2.seAfter,
      lastSkillPicked: skill2,
      itemsAdministered: [q1.item.id, q2.item.id],
    });

    // 2. Xóa Redis lần nữa -> ResumeSessionUseCase khôi phục chuẩn xác
    redisMap.clear();
    const resumed = await resumeSessionUseCase.execute(sessionId);
    expect(resumed.state).toMatchObject({
      theta: sub2.thetaAfter,
      se: sub2.seAfter,
      lastSkillPicked: skill2,
      itemsAdministered: [q1.item.id, q2.item.id],
    });

    // 3. Xóa Redis lần nữa -> Controller.getNextItem chọn đúng kỹ năng xen kẽ (== skill1) và không trùng câu đã làm
    redisMap.clear();
    const q3 = (await controller.getNextItem(sessionId, user)) as any;
    expect(q3.kind).toBe('item');
    expect(q3.item.skill).toBe(skill1);
    expect([q1.item.id, q2.item.id]).not.toContain(q3.item.id);
    expect(redisMap.get(sessionId)).toMatchObject({
      state: 'WAITING_FOR_ANSWER',
      currentItemId: q3.item.id,
      theta: sub2.thetaAfter,
      se: sub2.seAfter,
      itemsAdministered: [q1.item.id, q2.item.id],
    });

    // 4. Xóa Redis ngay trước khi submitResponse cho câu 3 -> SubmitResponseUseCase vẫn bảo toàn đủ 3 câu
    redisMap.clear();
    const sub3 = await submitResponseUseCase.execute({
      sessionId,
      itemId: q3.item.id,
      response: 'B',
    });
    expect(sub3.thetaAfter).not.toBe(sub1.thetaAfter);
    expect(redisMap.get(sessionId)).toMatchObject({
      state: 'READY_FOR_NEXT',
      currentItemId: null,
      theta: sub3.thetaAfter,
      se: sub3.seAfter,
      lastSkillPicked: skill1,
      itemsAdministered: [q1.item.id, q2.item.id, q3.item.id],
    });

    // 5. Câu 4 tiếp tục luân phiên sang skill2 và không trùng 3 câu trước
    const q4 = (await controller.getNextItem(sessionId, user)) as any;
    expect(q4.item.skill).toBe(skill2);
    expect([q1.item.id, q2.item.id, q3.item.id]).not.toContain(q4.item.id);
  });
});
