import {
  Injectable,
  Optional,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../../../shared/prisma/prisma.service';
import { resolveErrorPatternSkill } from '../../../../shared/utils/error-pattern-skill.util';
import { SessionStatus } from '../../domain/entities/test-session.entity';
import { UserRole } from '../../../auth/domain/enums/user-role.enum';
import { SessionCleanupService } from '../services/session-cleanup.service';

export interface SessionResultDto {
  sessionId: string;
  status: string;
  thetaFinal: number | null;
  seFinal: number | null;
  cefrLevel: string;
  confidenceLevel: string;
  boundaryEffect: boolean;
  confidenceInterval95: number[];
  totalItems: number;
  startedAt: Date;
  completedAt: Date | null;
  durationSeconds: number;
  stoppingReason: string | null;
  skillProfiles: any[];
  errorPatterns: any[];
  aiRecommendations: string[];
}

@Injectable()
export class GetSessionResultUseCase {
  constructor(
    private readonly prisma: PrismaService,
    @Optional()
    private readonly sessionCleanupService?: SessionCleanupService,
    @Optional()
    private readonly configService?: ConfigService,
  ) {}

  async execute(
    sessionId: string,
    userId: string,
    userRole: string,
  ): Promise<SessionResultDto> {
    const session = await this.prisma.testSession.findUnique({
      where: { id: sessionId },
      include: {
        // lastResponse phải là câu trả lời cuối cùng -> sắp xếp tăng dần.
        responses: { orderBy: { answeredAt: 'asc' } },
      },
    });

    if (!session) {
      throw new NotFoundException('Không tìm thấy phiên làm bài');
    }

    // SRS X + quyết định Q2 (11/12/2026): chỉ chính SV chủ phiên xem kết quả;
    // GV/Admin xem kết quả qua placement-profiles.
    if (userRole !== UserRole.STUDENT || session.studentId !== userId) {
      throw new ForbiddenException(
        'Bạn không có quyền truy cập kết quả bài thi này',
      );
    }

    let currentSession = session;

    // Issue #22 (STU_010): client gọi ngay tại 00:00 nên PHẢI bỏ qua grace
    // period để tự chốt phiên quá hạn thay vì trả 400 sai.
    if (
      currentSession.status === SessionStatus.IN_PROGRESS &&
      currentSession.expiresAt &&
      Date.now() >= currentSession.expiresAt.getTime() &&
      this.sessionCleanupService
    ) {
      await this.sessionCleanupService.cleanupIfExpired(currentSession, {
        ignoreGracePeriod: true,
      });

      // Đọc lại trạng thái sau khi lazy cleanup (COMPLETED hoặc ABANDONED).
      const refreshed = await this.prisma.testSession.findUnique({
        where: { id: sessionId },
        include: {
          responses: { orderBy: { answeredAt: 'asc' } },
        },
      });
      if (refreshed) {
        currentSession = refreshed;
      }
    }

    if (currentSession.status !== SessionStatus.COMPLETED) {
      throw new BadRequestException('Phiên làm bài chưa hoàn thành');
    }

    const profile = await this.prisma.languageProfile.findUnique({
      where: { testSessionId: sessionId },
    });

    if (!profile) {
      throw new NotFoundException(
        'Không tìm thấy hồ sơ năng lực (LanguageProfile) của phiên thi này',
      );
    }

    const durationSeconds = currentSession.completedAt
      ? Math.round(
          (currentSession.completedAt.getTime() -
            currentSession.startedAt.getTime()) /
            1000,
        )
      : 0;

    const priorSD = Math.sqrt(
      this.configService?.get<number>('cat.priorVariance') ?? 1.0,
    );
    const thetaFinal = currentSession.thetaFinal ?? profile.theta ?? 0;
    const seFinal = currentSession.seFinal ?? profile.standardError ?? priorSD;
    const ci95Lower = parseFloat((thetaFinal - 1.96 * seFinal).toFixed(4));
    const ci95Upper = parseFloat((thetaFinal + 1.96 * seFinal).toFixed(4));

    const rawSkillProfiles = Array.isArray(profile.skillProfiles)
      ? (profile.skillProfiles as any[])
      : [];
    const skillProfiles = rawSkillProfiles.map((s) => ({
      skill: s.skill ?? 'VOCABULARY',
      itemsAdministered:
        s.itemsAdministered ?? s.questionsCount ?? s.total ?? 0,
      correctCount: s.correctCount ?? 0,
      scorePercent: s.scorePercent,
      accuracyRate: s.accuracyRate,
    }));

    const rawErrorPatterns = Array.isArray(profile.errorPatterns)
      ? (profile.errorPatterns as any[])
      : [];
    const errorPatterns = rawErrorPatterns.map((e, index) => {
      const topicTag = e.topicTag ?? e.topic ?? `Chủ điểm ${index + 1}`;
      const skill = resolveErrorPatternSkill(topicTag, e.skill);
      const itemsAttempted =
        typeof e.itemsAttempted === 'number'
          ? e.itemsAttempted
          : typeof e.total === 'number'
            ? e.total
            : typeof e.count === 'number'
              ? e.count + (e.correctCount ?? 0)
              : 1;
      const correctCount =
        typeof e.correctCount === 'number' ? e.correctCount : 0;
      const accuracyRate =
        typeof e.accuracyRate === 'number'
          ? e.accuracyRate
          : itemsAttempted > 0
            ? parseFloat((correctCount / itemsAttempted).toFixed(2))
            : 0;
      const severity =
        e.severity ??
        (accuracyRate < 0.4 ? 'HIGH' : accuracyRate < 0.7 ? 'MEDIUM' : 'LOW');

      return {
        topicTag,
        skill,
        itemsAttempted,
        correctCount,
        accuracyRate,
        severity,
      };
    });

    return {
      sessionId: currentSession.id,
      status: currentSession.status,
      thetaFinal: currentSession.thetaFinal,
      seFinal: currentSession.seFinal,
      cefrLevel: profile.cefrLevel,
      confidenceLevel: profile.cefrConfidence,
      boundaryEffect: profile.boundaryEffect,
      confidenceInterval95: profile.confidenceInterval95 ?? [
        ci95Lower,
        ci95Upper,
      ],
      totalItems: currentSession.responses.length,
      startedAt: currentSession.startedAt,
      completedAt: currentSession.completedAt,
      durationSeconds,
      stoppingReason: currentSession.stoppingReason,
      skillProfiles,
      errorPatterns,
      aiRecommendations: (profile.aiRecommendations as string[]) ?? [],
    };
  }
}
