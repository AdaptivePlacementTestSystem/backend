import { LanguageProfileEntity } from '../../domain/entities/language-profile.entity';
import { formatCefrLabel } from '../../../../shared/utils/cefr-label.util';

/** URL schema công bố cho EduZ Ecosystem (SRS VII — Language Competency Profile v1). */
export const EDUZ_PROFILE_SCHEMA_V1 =
  'https://eduz.vn/schemas/language-profile/v1';

export interface EduZAbilityEstimateV1 {
  theta: number;
  standard_error: number;
  confidence_interval_95: [number, number];
}

export interface EduZSkillProfileV1 {
  score_percent: number;
  /** Rasch 1PL chỉ có một θ chung nên không suy ra CEFR theo kỹ năng (Q-05b / Q-D). */
  cefr_estimate: null;
  items_administered: number;
  correct_count: number;
}

export interface EduZErrorPatternV1 {
  topic_tag: string;
  skill: string;
  items_attempted: number;
  correct_count: number;
  accuracy_rate: number;
  severity: string;
}

export interface EduZTestMetadataV1 {
  items_administered: number;
  test_duration_seconds: number;
  algorithm: string;
  theta_init: number;
  quadrature_points: number;
  prior: string;
  item_bank_version: string;
  stopping_reason: string;
}

export interface EduZLanguageProfileV1 {
  $schema: string;
  student_id: string;
  test_session_id: string;
  completed_at: string;
  ability_estimate: EduZAbilityEstimateV1;
  cefr_level: string;
  cefr_confidence: string;
  boundary_effect: boolean;
  skill_profiles: Record<string, EduZSkillProfileV1>;
  error_patterns: EduZErrorPatternV1[];
  ai_recommendations: string[];
  test_metadata: EduZTestMetadataV1;
}

/** Giá trị CAT mặc định dùng để backfill bản ghi cũ thiếu metadata (Q-05d). */
export interface EduZProfileMapperDefaults {
  thetaInit: number;
  quadraturePoints: number;
  priorMean: number;
  priorVariance: number;
  itemBankVersion: string;
}

type RawRecord = Record<string, any>;

function asRecord(value: unknown): RawRecord {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as RawRecord)
    : {};
}

function pickNumber(record: RawRecord, keys: string[], fallback: number) {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'number' && Number.isFinite(value)) return value;
  }
  return fallback;
}

function pickString(record: RawRecord, keys: string[], fallback: string) {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) return value;
  }
  return fallback;
}

function computeDurationSeconds(
  metadata: RawRecord,
  profile: LanguageProfileEntity,
): number {
  const stored = pickNumber(metadata, ['test_duration_seconds'], NaN);
  if (Number.isFinite(stored)) return Math.max(0, Math.floor(stored));

  if (!profile.sessionStartedAt) return 0;
  const end = profile.sessionCompletedAt ?? profile.completedAt;
  const seconds = Math.floor(
    (end.getTime() - profile.sessionStartedAt.getTime()) / 1000,
  );
  return Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
}

/**
 * Chuẩn hoá `skill_profiles` về object key lowercase (SRS VII).
 * Chấp nhận cả bản ghi legacy dạng mảng `[{ skill, itemsAdministered, correctCount, accuracyRate }]`.
 */
function mapSkillProfiles(raw: unknown): Record<string, EduZSkillProfileV1> {
  const result: Record<string, EduZSkillProfileV1> = {};
  const entries: RawRecord[] = Array.isArray(raw)
    ? raw.filter(
        (entry): entry is RawRecord => !!entry && typeof entry === 'object',
      )
    : Object.entries(asRecord(raw)).map(([skill, value]) => ({
        skill,
        ...asRecord(value),
      }));

  for (const entry of entries) {
    const skill = String(entry.skill ?? '')
      .trim()
      .toLowerCase();
    if (!skill) continue;

    const itemsAdministered = Math.max(
      0,
      Math.floor(
        pickNumber(
          entry,
          ['items_administered', 'itemsAdministered', 'itemsAttempted'],
          0,
        ),
      ),
    );
    const correctCount = Math.max(
      0,
      Math.floor(pickNumber(entry, ['correct_count', 'correctCount'], 0)),
    );
    const accuracyRate = pickNumber(
      entry,
      ['accuracy_rate', 'accuracyRate'],
      itemsAdministered > 0 ? correctCount / itemsAdministered : 0,
    );

    result[skill] = {
      score_percent: Math.round(accuracyRate * 100),
      cefr_estimate: null,
      items_administered: itemsAdministered,
      correct_count: correctCount,
    };
  }

  return result;
}

function mapErrorPatterns(raw: unknown): EduZErrorPatternV1[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((entry): entry is RawRecord => !!entry && typeof entry === 'object')
    .map((entry) => {
      const itemsAttempted = Math.max(
        0,
        Math.floor(
          pickNumber(entry, ['items_attempted', 'itemsAttempted', 'total'], 0),
        ),
      );
      const correctCount = Math.max(
        0,
        Math.floor(pickNumber(entry, ['correct_count', 'correctCount'], 0)),
      );
      const accuracyRate = pickNumber(
        entry,
        ['accuracy_rate', 'accuracyRate'],
        itemsAttempted > 0
          ? Number((correctCount / itemsAttempted).toFixed(2))
          : 0,
      );

      return {
        topic_tag: pickString(entry, ['topic_tag', 'topicTag', 'topic'], ''),
        skill: pickString(entry, ['skill'], '').toLowerCase(),
        items_attempted: itemsAttempted,
        correct_count: correctCount,
        accuracy_rate: accuracyRate,
        severity: pickString(entry, ['severity'], '').toLowerCase(),
      };
    })
    .filter((entry) => entry.topic_tag !== '');
}

function mapTestMetadata(
  raw: unknown,
  profile: LanguageProfileEntity,
  defaults: EduZProfileMapperDefaults,
): EduZTestMetadataV1 {
  const metadata = asRecord(raw);
  // Metadata (nếu có) thắng; ngược lại backfill từ lý do dừng của phiên thi
  // để hồ sơ legacy vẫn xuất đúng `stopping_reason`.
  const stoppingReason = pickString(
    metadata,
    ['stopping_reason', 'stoppingReason'],
    profile.sessionStoppingReason ?? '',
  );

  return {
    items_administered: Math.max(
      0,
      Math.floor(
        pickNumber(
          metadata,
          ['items_administered', 'itemsAdministered', 'totalItems'],
          0,
        ),
      ),
    ),
    test_duration_seconds: computeDurationSeconds(metadata, profile),
    algorithm: pickString(metadata, ['algorithm'], 'CAT-Rasch-1PL'),
    theta_init: pickNumber(
      metadata,
      ['theta_init', 'thetaInit'],
      defaults.thetaInit,
    ),
    quadrature_points: Math.max(
      1,
      Math.floor(
        pickNumber(
          metadata,
          ['quadrature_points', 'quadraturePoints'],
          defaults.quadraturePoints,
        ),
      ),
    ),
    prior: pickString(
      metadata,
      ['prior'],
      `N(${defaults.priorMean},${defaults.priorVariance})`,
    ),
    item_bank_version: pickString(
      metadata,
      ['item_bank_version', 'itemBankVersion'],
      defaults.itemBankVersion,
    ),
    stopping_reason: stoppingReason.toLowerCase(),
  };
}

/**
 * EduZProfileMapper — hàm thuần chuyển domain entity sang payload SRS VII v1.
 * Không gọi DB, không ném HTTP exception để dễ test và tái sử dụng cho schema v2 (OCP).
 */
export function buildEduZProfileV1(
  profile: LanguageProfileEntity,
  studentCode: string,
  defaults: EduZProfileMapperDefaults,
): EduZLanguageProfileV1 {
  return {
    $schema: EDUZ_PROFILE_SCHEMA_V1,
    student_id: studentCode,
    test_session_id: profile.testSessionId,
    completed_at: profile.completedAt.toISOString(),
    ability_estimate: {
      theta: profile.abilityEstimate.theta,
      standard_error: profile.abilityEstimate.standardError,
      confidence_interval_95: profile.abilityEstimate.confidenceInterval95,
    },
    cefr_level: formatCefrLabel(profile.cefrLevel),
    cefr_confidence: String(profile.cefrConfidence).toLowerCase(),
    boundary_effect: profile.boundaryEffect,
    skill_profiles: mapSkillProfiles(profile.skillProfiles),
    error_patterns: mapErrorPatterns(profile.errorPatterns),
    ai_recommendations: Array.isArray(profile.aiRecommendations)
      ? profile.aiRecommendations
      : [],
    test_metadata: mapTestMetadata(profile.testMetadata, profile, defaults),
  };
}
