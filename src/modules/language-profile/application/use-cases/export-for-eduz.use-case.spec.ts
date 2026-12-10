import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import { ExportForEduZUseCase } from './export-for-eduz.use-case';
import { LanguageProfileEntity } from '../../domain/entities/language-profile.entity';
import { AbilityEstimateEntity } from '../../../cat-engine/domain/entities/ability-estimate.entity';
import { EDUZ_PROFILE_SCHEMA_V1 } from '../mappers/eduz-profile.mapper';

describe('ExportForEduZUseCase (SRS VII — JSON Schema v1)', () => {
  let repository: any;
  let configService: any;
  let useCase: ExportForEduZUseCase;

  function makeProfile(
    overrides: Partial<{
      cefrLevel: string;
      cefrConfidence: string;
      skillProfiles: any;
      errorPatterns: any;
      testMetadata: Record<string, any>;
      sessionStartedAt: Date | null;
      sessionCompletedAt: Date | null;
      sessionStoppingReason: string | null;
    }> = {},
  ) {
    return new LanguageProfileEntity(
      'profile-1',
      'student-uuid-1',
      'session-uuid-1',
      new Date('2026-12-10T10:05:00Z'),
      new AbilityEstimateEntity(2.3, 0.28, [1.75, 2.85]),
      (overrides.cefrLevel ?? 'C1_PLUS') as any,
      (overrides.cefrConfidence ?? 'HIGH') as any,
      true,
      overrides.skillProfiles ?? [
        {
          skill: 'VOCABULARY',
          itemsAdministered: 3,
          correctCount: 2,
          accuracyRate: 0.685,
        },
        {
          skill: 'GRAMMAR',
          itemsAdministered: 2,
          correctCount: 1,
          accuracyRate: 0.5,
        },
      ],
      overrides.errorPatterns ?? [
        {
          topicTag: 'Conditionals',
          skill: 'GRAMMAR',
          itemsAttempted: 2,
          correctCount: 0,
          itemsIncorrect: 2,
          accuracyRate: 0.25,
          severity: 'HIGH',
        },
      ],
      overrides.testMetadata ?? {
        itemsAdministered: 5,
        algorithm: 'CAT-Rasch-1PL',
        thetaFinal: 2.3,
        seFinal: 0.28,
        stoppingReason: 'SE_THRESHOLD',
      },
      ['Ưu tiên ôn tập Conditionals.'],
      '1.0',
      overrides.sessionStartedAt === undefined
        ? new Date('2026-12-10T10:03:30Z')
        : overrides.sessionStartedAt,
      overrides.sessionCompletedAt === undefined
        ? new Date('2026-12-10T10:05:00Z')
        : overrides.sessionCompletedAt,
      overrides.sessionStoppingReason === undefined
        ? null
        : overrides.sessionStoppingReason,
    );
  }

  beforeEach(() => {
    repository = { findLatestByStudentId: vi.fn() };
    configService = {
      get: vi.fn((key: string) => {
        const map: Record<string, string | number> = {
          'cat.thetaInit': -0.5,
          'cat.quadraturePoints': 41,
          'cat.priorMean': 0,
          'cat.priorVariance': 1,
          'eduz.itemBankVersion': '2.3.0',
        };
        return map[key];
      }),
    };
    useCase = new ExportForEduZUseCase(repository, configService);
  });

  it('xuất đúng cấu trúc SRS VII v1 và backfill metadata legacy từ config + phiên thi', async () => {
    repository.findLatestByStudentId.mockResolvedValue(makeProfile());

    const payload = await useCase.execute('student-uuid-1', 'SV20260001');

    expect(payload).toMatchObject({
      $schema: EDUZ_PROFILE_SCHEMA_V1,
      student_id: 'SV20260001',
      test_session_id: 'session-uuid-1',
      completed_at: '2026-12-10T10:05:00.000Z',
      ability_estimate: {
        theta: 2.3,
        standard_error: 0.28,
        confidence_interval_95: [1.75, 2.85],
      },
      cefr_level: 'C1+',
      cefr_confidence: 'high',
      boundary_effect: true,
      ai_recommendations: ['Ưu tiên ôn tập Conditionals.'],
    });
    expect(payload).not.toHaveProperty('overall');
    expect(payload).not.toHaveProperty('skills');
    expect(payload).not.toHaveProperty('schema_version');

    // skill_profiles là object key lowercase, score_percent tính từ accuracyRate.
    expect(payload.skill_profiles).toEqual({
      vocabulary: {
        score_percent: 69,
        cefr_estimate: null,
        items_administered: 3,
        correct_count: 2,
      },
      grammar: {
        score_percent: 50,
        cefr_estimate: null,
        items_administered: 2,
        correct_count: 1,
      },
    });
    expect(payload.skill_profiles.vocabulary.cefr_estimate).toBeNull();

    // error_patterns snake_case, skill/severity lowercase.
    expect(payload.error_patterns).toEqual([
      {
        topic_tag: 'Conditionals',
        skill: 'grammar',
        items_attempted: 2,
        correct_count: 0,
        accuracy_rate: 0.25,
        severity: 'high',
      },
    ]);

    expect(payload.test_metadata).toEqual({
      items_administered: 5,
      test_duration_seconds: 90,
      algorithm: 'CAT-Rasch-1PL',
      theta_init: -0.5,
      quadrature_points: 41,
      prior: 'N(0,1)',
      item_bank_version: '2.3.0',
      stopping_reason: 'se_threshold',
    });
  });

  it("format PRE_A1 thành 'Pre-A1' và đọc metadata snake_case có sẵn", async () => {
    repository.findLatestByStudentId.mockResolvedValue(
      makeProfile({
        cefrLevel: 'PRE_A1',
        cefrConfidence: 'LOW',
        testMetadata: {
          items_administered: 9,
          test_duration_seconds: 412,
          algorithm: 'CAT-Rasch-1PL',
          theta_init: -0.25,
          quadrature_points: 41,
          prior: 'N(0,1)',
          item_bank_version: '1.4.0',
          stopping_reason: 'MAX_ITEMS_REACHED',
        },
      }),
    );

    const payload = await useCase.execute('student-uuid-1', 'SV20260009');

    expect(payload.cefr_level).toBe('Pre-A1');
    expect(payload.cefr_confidence).toBe('low');
    expect(payload.test_metadata).toMatchObject({
      items_administered: 9,
      test_duration_seconds: 412,
      theta_init: -0.25,
      item_bank_version: '1.4.0',
      stopping_reason: 'max_items_reached',
    });
  });

  it('backfill skill_profiles từ dạng object legacy và duration = 0 khi thiếu mốc phiên', async () => {
    repository.findLatestByStudentId.mockResolvedValue(
      makeProfile({
        skillProfiles: {
          VOCABULARY: {
            itemsAdministered: 4,
            correctCount: 3,
          },
        },
        errorPatterns: [],
        sessionStartedAt: null,
        sessionCompletedAt: null,
      }),
    );

    const payload = await useCase.execute('student-uuid-1', 'SV20260001');

    expect(payload.skill_profiles).toEqual({
      vocabulary: {
        score_percent: 75,
        cefr_estimate: null,
        items_administered: 4,
        correct_count: 3,
      },
    });
    expect(payload.error_patterns).toEqual([]);
    expect(payload.test_metadata.test_duration_seconds).toBe(0);
  });

  it('legacy thiếu testMetadata.stoppingReason: backfill lowercase từ phiên thi', async () => {
    repository.findLatestByStudentId.mockResolvedValue(
      makeProfile({
        testMetadata: {
          itemsAdministered: 12,
          algorithm: 'CAT-Rasch-1PL',
        },
        sessionStoppingReason: 'SE_THRESHOLD',
      }),
    );

    const payload = await useCase.execute('student-uuid-1', 'SV20260001');

    expect(payload.test_metadata.stopping_reason).toBe('se_threshold');
  });

  it('metadata có stopping_reason: ưu tiên metadata hơn lý do dừng của phiên', async () => {
    repository.findLatestByStudentId.mockResolvedValue(
      makeProfile({
        testMetadata: {
          itemsAdministered: 12,
          algorithm: 'CAT-Rasch-1PL',
          stopping_reason: 'MAX_ITEMS_REACHED',
        },
        sessionStoppingReason: 'SE_THRESHOLD',
      }),
    );

    const payload = await useCase.execute('student-uuid-1', 'SV20260001');

    expect(payload.test_metadata.stopping_reason).toBe('max_items_reached');
  });

  it('thiếu accuracy_rate trong error_patterns: tự tính correct/attempted thay vì luôn 0', async () => {
    repository.findLatestByStudentId.mockResolvedValue(
      makeProfile({
        errorPatterns: [
          {
            topicTag: 'Past Simple',
            skill: 'GRAMMAR',
            itemsAttempted: 4,
            correctCount: 1,
          },
          {
            topicTag: 'Articles',
            skill: 'GRAMMAR',
            itemsAttempted: 0,
            correctCount: 0,
          },
        ],
      }),
    );

    const payload = await useCase.execute('student-uuid-1', 'SV20260001');

    expect(payload.error_patterns).toEqual([
      {
        topic_tag: 'Past Simple',
        skill: 'grammar',
        items_attempted: 4,
        correct_count: 1,
        accuracy_rate: 0.25,
        severity: '',
      },
      {
        topic_tag: 'Articles',
        skill: 'grammar',
        items_attempted: 0,
        correct_count: 0,
        accuracy_rate: 0,
        severity: '',
      },
    ]);
  });

  it('không tìm thấy hồ sơ: ném NotFoundException (404)', async () => {
    repository.findLatestByStudentId.mockResolvedValue(null);

    await expect(
      useCase.execute('student-uuid-1', 'SV20260001'),
    ).rejects.toThrow(NotFoundException);
  });
});
