import { Inject, Injectable } from '@nestjs/common';
import {
  formatExportTimestamp,
  slugifyFilenamePart,
} from '../../../../shared/utils/export-filename.util';
import {
  type IProfilePdfGenerator,
  PROFILE_PDF_GENERATOR,
  type ProfilePdfErrorPattern,
  type ProfilePdfSkillItem,
} from '../../domain/ports/profile-pdf-generator.port';
import { GetProfileUseCase } from './get-profile.use-case';

function readString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function parseSkillProfiles(raw: unknown): ProfilePdfSkillItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> =>
      Boolean(item && typeof item === 'object'),
    )
    .map((item) => {
      const itemsAnswered = Number(
        item.itemsAdministered ??
          item.itemsAnswered ??
          item.totalItems ??
          item.total ??
          0,
      );
      const correctCount = Number(item.correctCount ?? item.correct ?? 0);
      const accuracy =
        typeof item.accuracy === 'number'
          ? item.accuracy
          : typeof item.accuracyRate === 'number'
            ? item.accuracyRate
            : itemsAnswered > 0
              ? correctCount / itemsAnswered
              : 0;
      return {
        skill: readString(item.skill) ?? readString(item.name) ?? 'UNKNOWN',
        itemsAnswered,
        correctCount,
        accuracy,
        cefrEstimate: readString(item.cefrEstimate),
      };
    });
}

function parseErrorPatterns(raw: unknown): ProfilePdfErrorPattern[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> =>
      Boolean(item && typeof item === 'object'),
    )
    .map((item) => {
      const itemsAttempted =
        typeof item.itemsAttempted === 'number'
          ? item.itemsAttempted
          : typeof item.totalCount === 'number'
            ? item.totalCount
            : undefined;
      const correctCount =
        typeof item.correctCount === 'number' ? item.correctCount : undefined;
      const errorCount =
        typeof item.errorCount === 'number'
          ? item.errorCount
          : itemsAttempted != null && correctCount != null
            ? Math.max(0, itemsAttempted - correctCount)
            : undefined;
      const errorRate =
        typeof item.errorRate === 'number'
          ? item.errorRate
          : typeof item.accuracyRate === 'number'
            ? Math.max(0, 1 - item.accuracyRate)
            : undefined;
      return {
        topic:
          readString(item.topicTag) ??
          readString(item.topic) ??
          readString(item.label) ??
          'Chủ đề chưa phân loại',
        skill: readString(item.skill) ?? undefined,
        errorCount,
        totalCount: itemsAttempted,
        errorRate,
      };
    });
}

function parseRecommendations(raw: unknown): string[] {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw
      .map((item) => {
        if (typeof item === 'string') return item.trim();
        if (item && typeof item === 'object') {
          const obj = item as Record<string, unknown>;
          return (
            readString(obj.recommendation) ??
            readString(obj.text) ??
            readString(obj.title) ??
            ''
          );
        }
        return '';
      })
      .filter(Boolean);
  }
  if (typeof raw === 'string' && raw.trim()) return [raw.trim()];
  return [];
}

@Injectable()
export class ExportProfilePdfUseCase {
  constructor(
    private readonly getProfileUseCase: GetProfileUseCase,
    @Inject(PROFILE_PDF_GENERATOR)
    private readonly pdfGenerator: IProfilePdfGenerator,
  ) {}

  async execute(
    targetUserId: string,
  ): Promise<{ buffer: Buffer; filename: string }> {
    const profile = await this.getProfileUseCase.execute(targetUserId);
    const now = new Date();
    const codeSlug = slugifyFilenamePart(
      profile.student.studentCode || profile.student.fullName,
      'sinh-vien',
      30,
    );
    const filename = `phieu-ho-so-nang-luc-${codeSlug}-${formatExportTimestamp(now)}.pdf`;

    const latest = profile.latest
      ? {
          completedAt: String(profile.latest.completedAt ?? ''),
          cefrLevel: String(profile.latest.cefrLevel ?? ''),
          cefrConfidence: profile.latest.cefrConfidence
            ? String(profile.latest.cefrConfidence)
            : null,
          theta: Number(profile.latest.ability?.theta ?? 0),
          standardError: Number(profile.latest.ability?.standardError ?? 0),
          confidenceInterval95: (profile.latest.ability
            ?.confidenceInterval95 ?? [0, 0]) as [number, number],
          itemsAdministered:
            typeof profile.latest.meta?.itemsAdministered === 'number'
              ? profile.latest.meta.itemsAdministered
              : null,
          stoppingReason: profile.latest.meta?.stoppingReason
            ? String(profile.latest.meta.stoppingReason)
            : null,
          skillProfiles: parseSkillProfiles(profile.latest.skillProfiles),
          errorPatterns: parseErrorPatterns(profile.latest.errorPatterns),
          recommendations: parseRecommendations(
            profile.latest.aiRecommendations,
          ),
        }
      : null;

    const buffer = await this.pdfGenerator.generate({
      generatedAt: now,
      student: {
        studentCode: profile.student.studentCode,
        fullName: profile.student.fullName,
        email: profile.student.email,
      },
      latest,
      history: profile.history.map((h) => ({
        examRoundTitle: h.examRoundTitle,
        completedAt: h.completedAt ?? h.startedAt ?? null,
        itemsAdministered: h.itemsAdministered,
        cefrLevel: h.cefrLevel,
        theta: h.theta,
        standardError: h.standardError,
        status: h.status,
      })),
    });

    return { buffer, filename };
  }
}
