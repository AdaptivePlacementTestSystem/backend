import { ConfigService } from '@nestjs/config';
import { CEFRLevel, ItemStatus } from '@apt/shared-types';
import Redis from 'ioredis';
import { randomUUID } from 'node:crypto';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { UserRole } from '../src/modules/auth/domain/enums/user-role.enum';
import { CatEngineService } from '../src/modules/cat-engine/application/services/cat-engine.service';
import { CheckStoppingCriterionUseCase } from '../src/modules/cat-engine/application/use-cases/check-stopping-criterion.use-case';
import { ComputeEapUseCase } from '../src/modules/cat-engine/application/use-cases/compute-eap.use-case';
import { PickNextSkillUseCase } from '../src/modules/cat-engine/application/use-cases/pick-next-skill.use-case';
import { SelectNextItemUseCase } from '../src/modules/cat-engine/application/use-cases/select-next-item.use-case';
import { ItemEntity } from '../src/modules/item-bank/domain/entities/item.entity';
import { Skill } from '../src/modules/item-bank/domain/enums/skill.enum';
import { SessionCleanupService } from '../src/modules/test-session/application/services/session-cleanup.service';
import { GetCurrentRoundSessionUseCase } from '../src/modules/test-session/application/use-cases/get-current-round-session.use-case';
import { ResumeSessionUseCase } from '../src/modules/test-session/application/use-cases/resume-session.use-case';
import { StartSessionUseCase } from '../src/modules/test-session/application/use-cases/start-session.use-case';
import { SubmitResponseUseCase } from '../src/modules/test-session/application/use-cases/submit-response.use-case';
import { SessionResponseEntity } from '../src/modules/test-session/domain/entities/session-response.entity';
import { TestSessionEntity } from '../src/modules/test-session/domain/entities/test-session.entity';
import { RedisSessionCacheService } from '../src/modules/test-session/infrastructure/cache/redis-session-cache.service';
import { TestSessionController } from '../src/modules/test-session/presentation/test-session.controller';

const redisPort = Number(
  process.env.ADMIN_TEST_REDIS_PORT || process.env.REDIS_PORT,
);
const redisHost = process.env.REDIS_HOST ?? '127.0.0.1';
const shouldRunRedisE2E =
  Boolean(process.env.ADMIN_TEST_REDIS_PORT) &&
  Number.isFinite(redisPort) &&
  redisPort > 0;

describe.skipIf(!shouldRunRedisE2E)(
  'TestSession Redis recovery on real Redis (E2E)',
  () => {
    let rawRedis: Redis;
    let cacheService: RedisSessionCacheService;
    const createdSessionIds: string[] = [];

    const configValues: Record<string, unknown> = {
      'redis.host': redisHost,
      'redis.port': redisPort,
      'redis.ttlSeconds': 120,
      'cat.thetaInit': -0.5,
      'cat.priorMean': 0.0,
      'cat.priorVariance': 1.0,
      'cat.quadraturePoints': 41,
      'cat.maxItems': 25,
      'cat.seThreshold': 0.45,
      'cat.seMediumThreshold': 0.6,
      'cat.outlierThetaMin': -2.5,
      'cat.outlierThetaMax': 1.5,
      'cat.outlierMinItems': 8,
      'cat.outlierSeDelta': 0.01,
      'cat.boundaryMinItems': 8,
      'cat.itemBMin': -4.0,
      'cat.itemBMax': 4.0,
      'cat.sessionGraceSeconds': 60,
      'cat.topNItems': 5,
    };

    const configService = {
      get: <T>(key: string): T | undefined =>
        configValues[key] as T | undefined,
    } as ConfigService;

    beforeAll(async () => {
      rawRedis = new Redis({
        host: redisHost,
        port: redisPort,
        lazyConnect: true,
      });
      await rawRedis.connect();
      cacheService = new RedisSessionCacheService(configService);
      cacheService.onModuleInit();
      // Chờ kết nối async trong onModuleInit ổn định
      await new Promise((resolve) => setTimeout(resolve, 100));
    });

    afterEach(async () => {
      for (const sid of createdSessionIds.splice(0)) {
        await rawRedis.del(`session:${sid}:state`);
      }
    });

    afterAll(async () => {
      await cacheService?.onModuleDestroy();
      await rawRedis?.quit();
    });

    it('khôi phục đúng state từ DB khi Redis key bị mất giữa bài thi trên Redis thật', async () => {
      const studentId = randomUUID();
      const roundId = randomUUID();
      const sessionsDb = new Map<string, TestSessionEntity>();
      const makeItem = (id: string, skill: Skill, irtB: number) =>
        new ItemEntity(
          id,
          `Prompt ${id}`,
          { A: 'A', B: 'B', C: 'C', D: 'D' },
          'B',
          skill,
          CEFRLevel.B1,
          irtB,
          1.0,
          0.25,
          ItemStatus.FINAL_APPROVED,
        );
      const items = [
        makeItem('e2e-v1', Skill.VOCABULARY, -0.5),
        makeItem('e2e-v2', Skill.VOCABULARY, 0.2),
        makeItem('e2e-g1', Skill.GRAMMAR, -0.3),
        makeItem('e2e-g2', Skill.GRAMMAR, 0.3),
      ];

      const sessionRepository = {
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
          const item = items.find((i) => i.id === resp.itemId)!;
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
      } as any;

      const itemRepository = {
        findById: vi.fn(
          async (id: string) => items.find((i) => i.id === id) ?? null,
        ),
        findForCAT: vi.fn(
          async (
            skill: Skill,
            excludeIds: string[],
            theta: number,
            n: number,
          ) =>
            items
              .filter((i) => i.skill === skill && !excludeIds.includes(i.id))
              .sort(
                (a, b) => Math.abs(a.irtB - theta) - Math.abs(b.irtB - theta),
              )
              .slice(0, n),
        ),
      } as any;

      const prisma = {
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
            const s = Array.from(sessionsDb.values()).find(
              (x) =>
                x.studentId === where.studentId &&
                (!where.examRoundId || x.examRoundId === where.examRoundId) &&
                (!where.status || x.status === where.status),
            );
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
      } as any;

      const catEngine = new CatEngineService(
        new PickNextSkillUseCase(),
        new SelectNextItemUseCase(),
        new ComputeEapUseCase(configService),
        new CheckStoppingCriterionUseCase(configService),
      );
      const computeResult = {
        execute: vi.fn().mockResolvedValue(undefined),
      } as any;
      const cleanupService = new SessionCleanupService(
        prisma,
        configService,
        cacheService,
        computeResult,
      );
      const startUC = new StartSessionUseCase(
        sessionRepository,
        cacheService,
        prisma,
        configService,
        cleanupService,
      );
      const submitUC = new SubmitResponseUseCase(
        sessionRepository,
        cacheService,
        catEngine,
        itemRepository,
        computeResult,
      );
      const resumeUC = new ResumeSessionUseCase(
        sessionRepository,
        cacheService,
        cleanupService,
        itemRepository,
        configService,
      );
      const roundUC = new GetCurrentRoundSessionUseCase(
        prisma,
        configService,
        cacheService,
        cleanupService,
        itemRepository,
      );
      const controller = new TestSessionController(
        startUC,
        submitUC,
        resumeUC,
        {} as any,
        {} as any,
        {} as any,
        computeResult,
        cleanupService,
        configService,
        sessionRepository,
        catEngine,
        cacheService,
        itemRepository,
      );

      const user = {
        sub: studentId,
        email: 'e2e@test.local',
        role: UserRole.STUDENT,
      };
      const { sessionId } = await startUC.execute(studentId, roundId);
      createdSessionIds.push(sessionId);

      // Làm câu 1 và ghi vào Redis thật
      const q1 = (await controller.getNextItem(sessionId, user)) as any;
      const skill1 = q1.item.skill as Skill;
      const sub1 = await submitUC.execute({
        sessionId,
        itemId: q1.item.id,
        response: 'B',
      });

      const cachedBeforeEvict = await cacheService.getState(sessionId);
      expect(cachedBeforeEvict?.lastSkillPicked).toBe(skill1);
      expect(cachedBeforeEvict?.itemsAdministered).toEqual([q1.item.id]);

      // Xóa key trên Redis thật để mô phỏng Redis restart / mất dữ liệu
      await rawRedis.del(`session:${sessionId}:state`);
      expect(await cacheService.getState(sessionId)).toBeNull();

      // Resume khôi phục và ghi lại vào Redis thật
      const resumed = await resumeUC.execute(sessionId);
      expect(resumed.state.theta).toBe(sub1.thetaAfter);
      expect(resumed.state.se).toBe(sub1.seAfter);
      expect(resumed.state.lastSkillPicked).toBe(skill1);
      expect(resumed.state.itemsAdministered).toEqual([q1.item.id]);

      // Xóa key lần nữa -> GetCurrentRoundSession khôi phục và ghi lại Redis thật
      await rawRedis.del(`session:${sessionId}:state`);
      const roundRes = await roundUC.execute(
        roundId,
        studentId,
        UserRole.STUDENT,
      );
      expect(roundRes.itemCount).toBe(1);
      const rebuilt = await cacheService.getState(sessionId);
      expect(rebuilt?.lastSkillPicked).toBe(skill1);
      expect(rebuilt?.itemsAdministered).toEqual([q1.item.id]);

      // Xóa key lần nữa -> getNextItem luân phiên sang skill còn lại và không chọn lại q1
      await rawRedis.del(`session:${sessionId}:state`);
      const q2 = (await controller.getNextItem(sessionId, user)) as any;
      expect(q2.item.skill).not.toBe(skill1);
      expect(q2.item.id).not.toBe(q1.item.id);
    });
  },
);
