import {
  ApiProperty,
  ApiPropertyOptional,
  getSchemaPath,
} from '@nestjs/swagger';

export class AbilityResponseDto {
  @ApiProperty() theta: number;
  @ApiProperty() standardError: number;
  @ApiProperty({ type: [Number] }) confidenceInterval95: number[];
}

export class StudentHistoryResponseDto {
  @ApiProperty() sessionId: string;
  @ApiProperty() examRoundId: string;
  @ApiProperty() examRoundTitle: string;
  @ApiProperty({ format: 'date-time' }) startedAt: string;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' })
  completedAt: string | null;
  @ApiProperty() itemsAdministered: number;
  @ApiProperty({ type: String, nullable: true }) cefrLevel: string | null;
  @ApiProperty({ type: Number, nullable: true }) theta: number | null;
  @ApiProperty({ type: Number, nullable: true }) standardError: number | null;
  @ApiProperty() status: string;
  @ApiProperty({ type: String, nullable: true }) stoppingReason: string | null;
}

export class ProfileStudentInfoDto {
  @ApiProperty() id: string;
  @ApiProperty() studentCode: string;
  @ApiProperty() fullName: string;
  @ApiProperty() email: string;
}

export class ProfileMetaDto {
  @ApiProperty({ type: String, nullable: true })
  stoppingReason: string | null;
  @ApiProperty({ type: Number, nullable: true }) totalItems: number | null;
  @ApiProperty({ type: Number, nullable: true })
  itemsAdministered: number | null;
}

export class LatestProfileDto {
  @ApiProperty() sessionId: string;
  @ApiProperty({ format: 'date-time' }) completedAt: string;
  @ApiProperty() cefrLevel: string;
  @ApiProperty() cefrConfidence: string;
  @ApiProperty() boundaryEffect: boolean;
  @ApiProperty({ type: AbilityResponseDto }) ability: AbilityResponseDto;
  @ApiProperty({ type: ProfileMetaDto }) meta: ProfileMetaDto;
  @ApiProperty({ type: 'array', items: {} }) skillProfiles: unknown[];
  @ApiProperty({ type: 'array', items: {} }) errorPatterns: unknown[];
  @ApiPropertyOptional({ type: [String] }) aiRecommendations?: string[];
}

export class LanguageProfileResponseDto {
  @ApiProperty({ type: ProfileStudentInfoDto }) student: ProfileStudentInfoDto;
  @ApiProperty({ type: LatestProfileDto, nullable: true })
  latest: LatestProfileDto | null;
  @ApiProperty({ type: [StudentHistoryResponseDto] })
  history: StudentHistoryResponseDto[];
}

export class EduZAbilityEstimateDto {
  @ApiProperty() theta: number;
  @ApiProperty() standard_error: number;
  @ApiProperty({ type: [Number], minItems: 2, maxItems: 2 })
  confidence_interval_95: number[];
}

export class EduZSkillProfileDto {
  @ApiProperty() score_percent: number;
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Luôn null: Rasch 1PL chỉ có một θ chung, không suy ra CEFR theo kỹ năng (Q-05b).',
    example: null,
  })
  cefr_estimate: null;
  @ApiProperty() items_administered: number;
  @ApiProperty() correct_count: number;
}

export class EduZErrorPatternDto {
  @ApiProperty() topic_tag: string;
  @ApiProperty() skill: string;
  @ApiProperty() items_attempted: number;
  @ApiProperty() correct_count: number;
  @ApiProperty() accuracy_rate: number;
  @ApiProperty() severity: string;
}

export class EduZTestMetadataDto {
  @ApiProperty() items_administered: number;
  @ApiProperty() test_duration_seconds: number;
  @ApiProperty() algorithm: string;
  @ApiProperty() theta_init: number;
  @ApiProperty() quadrature_points: number;
  @ApiProperty() prior: string;
  @ApiProperty() item_bank_version: string;
  @ApiProperty() stopping_reason: string;
}

export class EduZProfileResponseDto {
  @ApiProperty({ name: '$schema' }) $schema: string;
  @ApiProperty() student_id: string;
  @ApiProperty() test_session_id: string;
  @ApiProperty({ format: 'date-time' }) completed_at: string;
  @ApiProperty({ type: EduZAbilityEstimateDto })
  ability_estimate: EduZAbilityEstimateDto;
  @ApiProperty() cefr_level: string;
  @ApiProperty() cefr_confidence: string;
  @ApiProperty() boundary_effect: boolean;
  @ApiProperty({
    type: 'object',
    additionalProperties: { $ref: getSchemaPath(EduZSkillProfileDto) },
  })
  skill_profiles: Record<string, EduZSkillProfileDto>;
  @ApiProperty({ type: [EduZErrorPatternDto] })
  error_patterns: EduZErrorPatternDto[];
  @ApiProperty({ type: [String] }) ai_recommendations: string[];
  @ApiProperty({ type: EduZTestMetadataDto })
  test_metadata: EduZTestMetadataDto;
}
