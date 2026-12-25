import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { PrismaService } from '../../../../shared/prisma/prisma.service';
import { formatCefrLabel } from '../../../../shared/utils/cefr-label.util';
import { UserRole } from '../../../auth/domain/enums/user-role.enum';
import { type IMailPort } from '../../../mail/domain/ports/mail.port';
import { PrismaLanguageProfileRepository } from '../../infrastructure/persistence/prisma-language-profile.repository';
import {
  SendAcademicAdviceDto,
  SendAcademicAdviceResponseDto,
} from '../dto/send-academic-advice.dto';

const ROLE_LABEL: Record<string, string> = {
  [UserRole.ADMIN]: 'Quản trị viên',
  [UserRole.TEACHER]: 'Giảng viên',
};

@Injectable()
export class SendAcademicAdviceUseCase {
  private readonly logger = new Logger(SendAcademicAdviceUseCase.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly profileRepo: PrismaLanguageProfileRepository,
    @Inject('IMailPort') private readonly mailPort: IMailPort,
  ) {}

  async execute(
    targetUserId: string,
    senderUserId: string,
    dto: SendAcademicAdviceDto,
  ): Promise<SendAcademicAdviceResponseDto> {
    const [student, sender, latestProfile] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: targetUserId },
        select: {
          fullName: true,
          email: true,
          studentProfile: { select: { studentCode: true } },
        },
      }),
      this.prisma.user.findUnique({
        where: { id: senderUserId },
        select: { fullName: true, email: true, role: true },
      }),
      this.profileRepo.findLatestByStudentId(targetUserId),
    ]);

    if (!student) {
      throw new NotFoundException('Không tìm thấy hồ sơ sinh viên.');
    }
    if (!student.email) {
      throw new BadRequestException(
        'Sinh viên chưa có địa chỉ email nên không thể gửi tư vấn học thuật.',
      );
    }

    const senderName = sender?.fullName ?? 'Giảng viên / Quản trị viên';
    const senderRoleLabel = ROLE_LABEL[sender?.role ?? ''] ?? 'Cán bộ học vụ';

    try {
      await this.mailPort.sendAcademicAdvice({
        to: student.email,
        studentName: student.fullName,
        studentCode: student.studentProfile?.studentCode ?? 'N/A',
        subject: dto.subject,
        message: dto.message,
        senderName,
        senderRoleLabel,
        senderEmail: sender?.email ?? undefined,
        latestSummary: latestProfile
          ? {
              cefrLabel: formatCefrLabel(latestProfile.cefrLevel),
              theta: latestProfile.abilityEstimate.theta,
              standardError: latestProfile.abilityEstimate.standardError,
            }
          : undefined,
      });
    } catch (error) {
      this.logger.error(
        `Gửi email tư vấn học thuật thất bại: ${(error as Error).message}`,
      );
      throw new ServiceUnavailableException(
        'Không thể gửi email lúc này. Vui lòng kiểm tra cấu hình SMTP hoặc thử lại sau.',
      );
    }

    return {
      sent: true,
      to: student.email,
      sentAt: new Date().toISOString(),
    };
  }
}
