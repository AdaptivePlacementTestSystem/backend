import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { AuthThrottlerGuard } from '../../auth/infrastructure/throttling/auth-throttler.guard';
import { GetProfileUseCase } from '../application/use-cases/get-profile.use-case';
import { GetStudentHistoryUseCase } from '../application/use-cases/get-student-history.use-case';
import { ExportForEduZUseCase } from '../application/use-cases/export-for-eduz.use-case';
import { SendAcademicAdviceUseCase } from '../application/use-cases/send-academic-advice.use-case';
import { ExportProfilePdfUseCase } from '../application/use-cases/export-profile-pdf.use-case';
import {
  SendAcademicAdviceDto,
  SendAcademicAdviceResponseDto,
} from '../application/dto/send-academic-advice.dto';
import { JwtAuthGuard } from '../../../shared/guards/jwt-auth.guard';
import { RolesGuard } from '../../../shared/guards/roles.guard';
import { Roles } from '../../../shared/decorators/roles.decorator';
import { UserRole } from '../../auth/domain/enums/user-role.enum';
import { buildContentDisposition } from '../../../shared/utils/export-filename.util';
import { ProfileAccessGuard } from './guards/profile-access.guard';
import { EduZApiKeyGuard } from './guards/eduz-api-key.guard';
import {
  ApiBearerAuth,
  ApiExtraModels,
  ApiOkResponse,
  ApiParam,
  ApiProduces,
  ApiSecurity,
} from '@nestjs/swagger';
import {
  EduZProfileResponseDto,
  EduZSkillProfileDto,
  LanguageProfileResponseDto,
  StudentHistoryResponseDto,
} from './profile-response.dto';

@ApiExtraModels(EduZSkillProfileDto)
@Controller('placement-profiles')
export class LanguageProfileController {
  constructor(
    private readonly getProfileUseCase: GetProfileUseCase,
    private readonly getStudentHistoryUseCase: GetStudentHistoryUseCase,
    private readonly exportForEduZUseCase: ExportForEduZUseCase,
    private readonly sendAcademicAdviceUseCase: SendAcademicAdviceUseCase,
    private readonly exportProfilePdfUseCase: ExportProfilePdfUseCase,
  ) {}

  /**
   * Sinh viên / Giảng viên / Admin xem profile
   * Áp dụng ProfileAccessGuard tra cứu qua MSSV :studentCode (Quyết định A12).
   */
  @Get(':studentCode')
  @ApiBearerAuth()
  @ApiParam({ name: 'studentCode', type: String })
  @ApiOkResponse({ type: LanguageProfileResponseDto })
  @UseGuards(JwtAuthGuard, ProfileAccessGuard)
  async getProfile(@Req() req: any) {
    const target = req.targetStudent;
    return this.getProfileUseCase.execute(target.userId);
  }

  /**
   * Lịch sử làm bài thi của sinh viên (UCSV06 / S07)
   */
  @Get(':studentCode/history')
  @ApiBearerAuth()
  @ApiParam({ name: 'studentCode', type: String })
  @ApiOkResponse({ type: StudentHistoryResponseDto, isArray: true })
  @UseGuards(JwtAuthGuard, ProfileAccessGuard)
  async getHistory(@Req() req: any) {
    const target = req.targetStudent;
    return this.getStudentHistoryUseCase.execute(target.userId);
  }

  /**
   * Xuất phiếu hồ sơ năng lực tiếng Anh định dạng PDF chuẩn A4
   */
  @Get(':studentCode/pdf')
  @ApiBearerAuth()
  @ApiParam({ name: 'studentCode', type: String })
  @ApiProduces('application/pdf')
  @ApiOkResponse({
    content: {
      'application/pdf': { schema: { type: 'string', format: 'binary' } },
    },
  })
  @UseGuards(JwtAuthGuard, ProfileAccessGuard)
  async exportPdf(@Req() req: any): Promise<StreamableFile> {
    const target = req.targetStudent;
    const { buffer, filename } = await this.exportProfilePdfUseCase.execute(
      target.userId,
    );
    return new StreamableFile(buffer, {
      type: 'application/pdf',
      disposition: buildContentDisposition(filename),
    });
  }

  /**
   * Gửi email tư vấn học thuật trực tiếp từ hệ thống (Admin / Teacher)
   */
  @Post(':studentCode/advice')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiParam({ name: 'studentCode', type: String })
  @ApiOkResponse({ type: SendAcademicAdviceResponseDto })
  @SkipThrottle({ login: true, forgot: true, reset: true })
  @Throttle({ advice: { limit: 10, ttl: 60000 } })
  @UseGuards(JwtAuthGuard, RolesGuard, ProfileAccessGuard, AuthThrottlerGuard)
  @Roles(UserRole.ADMIN, UserRole.TEACHER)
  async sendAcademicAdvice(
    @Req() req: any,
    @Body() dto: SendAcademicAdviceDto,
  ): Promise<SendAcademicAdviceResponseDto> {
    const target = req.targetStudent;
    return this.sendAcademicAdviceUseCase.execute(
      target.userId,
      req.user.sub,
      dto,
    );
  }

  /**
   * Endpoint xuất JSON cho EduZ Ecosystem qua M2M API Key
   */
  @Get(':studentCode/eduz-export')
  @ApiSecurity('eduzApiKey')
  @ApiOkResponse({ type: EduZProfileResponseDto })
  @UseGuards(EduZApiKeyGuard, ProfileAccessGuard)
  async exportForEduZ(
    @Req() req: any,
    @Param('studentCode') studentCode: string,
  ) {
    const target = req.targetStudent;
    return this.exportForEduZUseCase.execute(target.userId, studentCode);
  }
}
