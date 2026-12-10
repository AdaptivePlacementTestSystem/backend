import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ComputeResultUseCase } from './compute-result.use-case';
import { StoppingReason } from '../../domain/entities/test-session.entity';
import { NotFoundException } from '@nestjs/common';
import { CEFRLevel, CEFRConfidence } from '@prisma/client';

describe('ComputeResultUseCase', () => {
  let useCase: ComputeResultUseCase;
  let sessionRepository: any;
  let prisma: any;

  beforeEach(() => {
    sessionRepository = {
      complete: vi.fn().mockResolvedValue(undefined),
    };
    prisma = {
      testSession: {
        findUnique: vi.fn(),
      },
      languageProfile: {
        findUnique: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({}),
        update: vi.fn().mockResolvedValue({}),
      },
    };

    useCase = new ComputeResultUseCase(sessionRepository, prisma);
  });

  it('quăng NotFoundException nếu không tìm thấy phiên', async () => {
    prisma.testSession.findUnique.mockResolvedValue(null);
    await expect(
      useCase.execute('invalid', 0.5, 0.3, StoppingReason.SE_THRESHOLD),
    ).rejects.toThrow(NotFoundException);
  });

  it('tính toán chính xác skillProfiles và errorPatterns theo Phương án 1 (Q-D)', async () => {
    const mockSession = {
      id: 'session-123',
      studentId: 'student-456',
      responses: [
        {
          isCorrect: true,
          item: { skill: 'VOCABULARY', topicTag: 'Idioms' },
        },
        {
          isCorrect: false,
          item: { skill: 'VOCABULARY', topicTag: 'Phrasal Verbs' },
        },
        {
          isCorrect: true,
          item: { skill: 'GRAMMAR', topicTag: 'Tenses' },
        },
        {
          isCorrect: false,
          item: { skill: 'GRAMMAR', topicTag: 'Conditionals' },
        },
        {
          isCorrect: false,
          item: { skill: 'GRAMMAR', topicTag: 'Conditionals' },
        },
      ],
    };

    prisma.testSession.findUnique.mockResolvedValue(mockSession);

    await useCase.execute(
      'session-123',
      0.85,
      0.31,
      StoppingReason.SE_THRESHOLD,
    );

    expect(sessionRepository.complete).toHaveBeenCalledWith(
      'session-123',
      0.85,
      0.31,
      StoppingReason.SE_THRESHOLD,
    );

    expect(prisma.languageProfile.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          studentId: 'student-456',
          testSessionId: 'session-123',
          theta: 0.85,
          standardError: 0.31,
          cefrLevel: CEFRLevel.B1,
          cefrConfidence: CEFRConfidence.HIGH,
          skillProfiles: expect.arrayContaining([
            expect.objectContaining({
              skill: 'VOCABULARY',
              itemsAdministered: 2,
              correctCount: 1,
            }),
            expect.objectContaining({
              skill: 'GRAMMAR',
              itemsAdministered: 3,
              correctCount: 1,
            }),
          ]),
          errorPatterns: expect.arrayContaining([
            expect.objectContaining({
              topicTag: 'Conditionals',
              skill: 'GRAMMAR',
              correctCount: 0,
              itemsAttempted: 2,
              severity: 'HIGH',
            }),
          ]),
        }),
      }),
    );
  });

  it.each([
    { se: 0.44, expected: CEFRConfidence.HIGH },
    { se: 0.45, expected: CEFRConfidence.MEDIUM },
    { se: 0.59, expected: CEFRConfidence.MEDIUM },
    { se: 0.6, expected: CEFRConfidence.LOW },
  ])(
    'phân loại cefrConfidence mặc định với SE=$se -> $expected',
    async ({ se, expected }) => {
      prisma.testSession.findUnique.mockResolvedValue({
        id: 'session-conf',
        studentId: 'student-1',
        responses: [],
      });

      await useCase.execute(
        'session-conf',
        0.2,
        se,
        StoppingReason.SE_THRESHOLD,
      );

      expect(prisma.languageProfile.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            cefrConfidence: expected,
          }),
        }),
      );
    },
  );

  it('đọc ngưỡng seThreshold, seMediumThreshold, outlierThetaMin, outlierThetaMax từ ConfigService', async () => {
    const customConfig = {
      get: vi.fn((key: string) => {
        const map: Record<string, number> = {
          'cat.seThreshold': 0.35,
          'cat.seMediumThreshold': 0.5,
          'cat.outlierThetaMax': 2.0,
          'cat.outlierThetaMin': -2.0,
        };
        return map[key];
      }),
    };
    const customUseCase = new ComputeResultUseCase(
      sessionRepository,
      prisma,
      customConfig as any,
    );

    prisma.testSession.findUnique.mockResolvedValue({
      id: 'session-custom',
      studentId: 'student-1',
      responses: [{ isCorrect: true, item: { skill: 'VOCABULARY' } }],
    });

    // SE = 0.40 >= custom seThreshold 0.35 && < custom seMediumThreshold 0.50 -> MEDIUM
    // theta = 1.8 <= custom outlierThetaMax 2.0 -> boundaryEffect = false
    await customUseCase.execute(
      'session-custom',
      1.8,
      0.4,
      StoppingReason.MAX_ITEMS_REACHED,
    );

    expect(prisma.languageProfile.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          cefrLevel: CEFRLevel.B2,
          cefrConfidence: CEFRConfidence.MEDIUM,
          boundaryEffect: false,
        }),
      }),
    );

    // SE = 0.50 >= 0.50 -> LOW, theta = 2.1 > 2.0 -> boundaryEffect = true, C1_PLUS
    await customUseCase.execute(
      'session-custom',
      2.1,
      0.5,
      StoppingReason.ITEM_BANK_BOUNDARY,
    );

    expect(prisma.languageProfile.create).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          cefrLevel: CEFRLevel.C1_PLUS,
          cefrConfidence: CEFRConfidence.LOW,
          boundaryEffect: true,
        }),
      }),
    );
  });

  it('cập nhật LanguageProfile hiện có và ánh xạ đủ các mức CEFR + khuyến nghị', async () => {
    prisma.languageProfile.findUnique.mockResolvedValue({ id: 'profile-1' });
    prisma.testSession.findUnique.mockResolvedValue({
      id: 'session-upd',
      studentId: 'student-1',
      responses: [
        { isCorrect: false, item: { skill: 'VOCABULARY', topicTag: 'T1' } },
        { isCorrect: false, item: { skill: 'GRAMMAR', topicTag: 'T2' } },
      ],
    });

    await useCase.execute(
      'session-upd',
      -2.6,
      0.7,
      StoppingReason.ITEM_BANK_BOUNDARY,
    );

    expect(prisma.languageProfile.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'profile-1' },
        data: expect.objectContaining({
          cefrLevel: CEFRLevel.PRE_A1,
          boundaryEffect: true,
          cefrConfidence: CEFRConfidence.LOW,
        }),
      }),
    );

    for (const [theta, level] of [
      [-1.5, CEFRLevel.A1],
      [-0.5, CEFRLevel.A2],
      [0.5, CEFRLevel.B1],
      [1.5, CEFRLevel.B2],
      [2.5, CEFRLevel.C1_PLUS],
    ] as const) {
      await useCase.execute(
        'session-upd',
        theta,
        0.3,
        StoppingReason.SE_THRESHOLD,
      );
      expect(prisma.languageProfile.update).toHaveBeenLastCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ cefrLevel: level }),
        }),
      );
    }
  });
});
