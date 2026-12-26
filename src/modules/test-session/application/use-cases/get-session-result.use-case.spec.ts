import { describe, it, expect, vi, beforeEach } from 'vitest';
import { GetSessionResultUseCase } from './get-session-result.use-case';
import { SessionCleanupService } from '../services/session-cleanup.service';
import {
  NotFoundException,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import {
  SessionStatus,
  StoppingReason,
} from '../../domain/entities/test-session.entity';
import { UserRole } from '../../../auth/domain/enums/user-role.enum';

describe('GetSessionResultUseCase', () => {
  let useCase: GetSessionResultUseCase;
  let prisma: any;
  let cleanupService: SessionCleanupService;
  let computeResult: any;

  beforeEach(() => {
    prisma = {
      testSession: {
        findUnique: vi.fn(),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      languageProfile: {
        findUnique: vi.fn(),
      },
    };

    computeResult = {
      execute: vi.fn().mockResolvedValue(undefined),
    };
    const configService = {
      get: vi.fn((key: string) => {
        if (key === 'cat.sessionGraceSeconds') return 60;
        if (key === 'cat.boundaryMinItems') return 8;
        return undefined;
      }),
    };
    const cacheService = {
      deleteState: vi.fn().mockResolvedValue(undefined),
    };

    cleanupService = new SessionCleanupService(
      prisma,
      configService as never,
      cacheService as never,
      computeResult,
    );

    useCase = new GetSessionResultUseCase(prisma);
  });

  it('quăng NotFoundException nếu không tìm thấy phiên', async () => {
    prisma.testSession.findUnique.mockResolvedValue(null);
    await expect(
      useCase.execute('invalid', 'student-1', UserRole.STUDENT),
    ).rejects.toThrow(NotFoundException);
  });

  it('quăng ForbiddenException nếu sinh viên mở phiên của người khác', async () => {
    prisma.testSession.findUnique.mockResolvedValue({
      id: 'session-1',
      studentId: 'student-2',
      status: SessionStatus.COMPLETED,
    });

    await expect(
      useCase.execute('session-1', 'student-1', UserRole.STUDENT),
    ).rejects.toThrow(ForbiddenException);
  });

  it.each([UserRole.TEACHER, UserRole.ADMIN])(
    'quăng ForbiddenException khi %s mở kết quả phiên (Q2, chỉ chủ phiên STUDENT)',
    async (role) => {
      prisma.testSession.findUnique.mockResolvedValue({
        id: 'session-1',
        studentId: 'student-2',
        status: SessionStatus.COMPLETED,
      });

      await expect(
        useCase.execute('session-1', 'staff-1', role),
      ).rejects.toThrow(ForbiddenException);
    },
  );

  it('quăng BadRequestException nếu phiên chưa COMPLETED', async () => {
    prisma.testSession.findUnique.mockResolvedValue({
      id: 'session-1',
      studentId: 'student-1',
      status: SessionStatus.IN_PROGRESS,
    });

    await expect(
      useCase.execute('session-1', 'student-1', UserRole.STUDENT),
    ).rejects.toThrow(BadRequestException);
  });

  it('quăng NotFoundException nếu phiên COMPLETED nhưng không tìm thấy LanguageProfile', async () => {
    prisma.testSession.findUnique.mockResolvedValue({
      id: 'session-1',
      studentId: 'student-1',
      status: SessionStatus.COMPLETED,
    });
    prisma.languageProfile.findUnique.mockResolvedValue(null);

    await expect(
      useCase.execute('session-1', 'student-1', UserRole.STUDENT),
    ).rejects.toThrow(NotFoundException);
  });

  it('trả về đầy đủ kết quả, thước đo và phân tích kỹ năng cho màn S05', async () => {
    const startedAt = new Date('2026-11-11T08:00:00Z');
    const completedAt = new Date('2026-11-11T08:35:00Z');

    prisma.testSession.findUnique.mockResolvedValue({
      id: 'session-1',
      studentId: 'student-1',
      status: SessionStatus.COMPLETED,
      thetaFinal: 0.65,
      seFinal: 0.32,
      startedAt,
      completedAt,
      stoppingReason: StoppingReason.SE_THRESHOLD,
      responses: [{}, {}, {}],
    });

    prisma.languageProfile.findUnique.mockResolvedValue({
      cefrLevel: 'B1',
      cefrConfidence: 'HIGH',
      boundaryEffect: false,
      confidenceInterval95: [0.02, 1.28],
      skillProfiles: [
        { skill: 'VOCABULARY', itemsAdministered: 12, correctCount: 9 },
        { skill: 'GRAMMAR', itemsAdministered: 13, correctCount: 7 },
      ],
      errorPatterns: [
        { topicTag: 'Articles', skill: 'GRAMMAR', severity: 'HIGH' },
      ],
      aiRecommendations: ['Cần luyện tập thêm mạo từ'],
    });

    const result = await useCase.execute(
      'session-1',
      'student-1',
      UserRole.STUDENT,
    );

    expect(result.sessionId).toBe('session-1');
    expect(result.cefrLevel).toBe('B1');
    expect(result.boundaryEffect).toBe(false);
    expect(result.skillProfiles).toHaveLength(2);
    expect(result.errorPatterns).toHaveLength(1);
    expect(result.durationSeconds).toBe(2100);
  });

  it('tự chốt COMPLETED + TIMEOUT khi hết giờ và đã làm >= 8 câu (Issue #22 / STU_010)', async () => {
    const startedAt = new Date(Date.now() - 45 * 60 * 1000);
    const completedAt = new Date();
    const responses = Array.from({ length: 8 }, (_, index) => ({
      thetaAfter: index === 7 ? 0.42 : 0.1,
      seAfter: 0.3,
      answeredAt: new Date(startedAt.getTime() + index * 1000),
    }));

    const inProgressSession = {
      id: 'session-1',
      studentId: 'student-1',
      status: SessionStatus.IN_PROGRESS,
      thetaFinal: null,
      seFinal: null,
      startedAt,
      completedAt: null,
      expiresAt: new Date(Date.now() - 1000), // vừa hết giờ (00:00)
      stoppingReason: null,
      responses,
    };
    const completedSession = {
      ...inProgressSession,
      status: SessionStatus.COMPLETED,
      thetaFinal: 0.42,
      seFinal: 0.3,
      completedAt,
      stoppingReason: StoppingReason.TIMEOUT,
    };

    prisma.testSession.findUnique
      .mockResolvedValueOnce(inProgressSession)
      .mockResolvedValueOnce(completedSession);
    prisma.languageProfile.findUnique.mockResolvedValue({
      cefrLevel: 'B1',
      cefrConfidence: 'HIGH',
      boundaryEffect: false,
      confidenceInterval95: [0.0, 0.9],
      skillProfiles: [],
      errorPatterns: [],
      aiRecommendations: [],
    });

    const useCaseWithCleanup = new GetSessionResultUseCase(
      prisma,
      cleanupService,
    );
    const result = await useCaseWithCleanup.execute(
      'session-1',
      'student-1',
      UserRole.STUDENT,
    );

    expect(computeResult.execute).toHaveBeenCalledWith(
      'session-1',
      0.42,
      0.3,
      StoppingReason.TIMEOUT,
    );
    expect(result.status).toBe(SessionStatus.COMPLETED);
    expect(result.stoppingReason).toBe(StoppingReason.TIMEOUT);
    expect(result.totalItems).toBe(8);
    // Đọc lại session sau khi lazy cleanup chốt phiên.
    expect(prisma.testSession.findUnique).toHaveBeenCalledTimes(2);
  });

  it('chốt ABANDONED + TIMEOUT và vẫn ném BadRequestException khi hết giờ nhưng < 8 câu (Issue #22 / STU_011)', async () => {
    const startedAt = new Date(Date.now() - 45 * 60 * 1000);
    const responses = Array.from({ length: 3 }, (_, index) => ({
      thetaAfter: -0.1,
      seAfter: 0.6,
      answeredAt: new Date(startedAt.getTime() + index * 1000),
    }));

    const inProgressSession = {
      id: 'session-1',
      studentId: 'student-1',
      status: SessionStatus.IN_PROGRESS,
      thetaFinal: null,
      seFinal: null,
      startedAt,
      completedAt: null,
      expiresAt: new Date(Date.now() - 1000),
      stoppingReason: null,
      responses,
    };
    const abandonedSession = {
      ...inProgressSession,
      status: SessionStatus.ABANDONED,
      completedAt: new Date(),
      stoppingReason: StoppingReason.TIMEOUT,
    };

    prisma.testSession.findUnique
      .mockResolvedValueOnce(inProgressSession)
      .mockResolvedValueOnce(abandonedSession);

    const useCaseWithCleanup = new GetSessionResultUseCase(
      prisma,
      cleanupService,
    );

    await expect(
      useCaseWithCleanup.execute('session-1', 'student-1', UserRole.STUDENT),
    ).rejects.toThrow(BadRequestException);

    expect(prisma.testSession.updateMany).toHaveBeenCalledWith({
      where: { id: 'session-1', status: SessionStatus.IN_PROGRESS },
      data: expect.objectContaining({
        status: SessionStatus.ABANDONED,
        stoppingReason: StoppingReason.TIMEOUT,
      }),
    });
    expect(computeResult.execute).not.toHaveBeenCalled();
    expect(prisma.languageProfile.findUnique).not.toHaveBeenCalled();
  });

  it('fallback seFinal về priorSD = sqrt(priorVariance) (1.0 mặc định hoặc từ ConfigService) thay vì 0.35 khi tính CI95', async () => {
    const startedAt = new Date('2026-11-11T08:00:00Z');
    const completedAt = new Date('2026-11-11T08:10:00Z');

    prisma.testSession.findUnique.mockResolvedValue({
      id: 'session-ci',
      studentId: 'student-1',
      status: SessionStatus.COMPLETED,
      thetaFinal: 0.5,
      seFinal: null,
      startedAt,
      completedAt,
      stoppingReason: StoppingReason.SE_THRESHOLD,
      responses: [],
    });
    prisma.languageProfile.findUnique.mockResolvedValue({
      cefrLevel: 'B1',
      cefrConfidence: 'LOW',
      boundaryEffect: false,
      confidenceInterval95: null,
      skillProfiles: [],
      errorPatterns: [],
      aiRecommendations: [],
    });

    // Mặc định priorVariance = 1.0 -> priorSD = 1.0 -> [0.5 - 1.96, 0.5 + 1.96] = [-1.46, 2.46]
    const defaultRes = await useCase.execute(
      'session-ci',
      'student-1',
      UserRole.STUDENT,
    );
    expect(defaultRes.confidenceInterval95).toEqual([-1.46, 2.46]);

    // Custom priorVariance = 0.81 -> priorSD = 0.9 -> [0.5 - 1.764, 0.5 + 1.764] = [-1.264, 2.264]
    const customConfig = {
      get: vi.fn((key: string) =>
        key === 'cat.priorVariance' ? 0.81 : undefined,
      ),
    };
    const customUseCase = new GetSessionResultUseCase(
      prisma,
      cleanupService,
      customConfig as any,
    );
    const customRes = await customUseCase.execute(
      'session-ci',
      'student-1',
      UserRole.STUDENT,
    );
    expect(customRes.confidenceInterval95).toEqual([-1.264, 2.264]);
  });
});
