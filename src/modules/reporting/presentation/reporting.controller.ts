import { Controller, Get, UseGuards, Res, Query } from '@nestjs/common';
import { GenerateClassReportUseCase } from '../application/use-cases/generate-class-report.use-case';
import { GetClassErrorPatternsUseCase } from '../application/use-cases/get-class-error-patterns.use-case';
import { ExportCsvUseCase } from '../application/use-cases/export-csv.use-case';
import { GetSystemOverviewUseCase } from '../application/use-cases/get-system-overview.use-case';
import { ListReportExamRoundsUseCase } from '../application/use-cases/list-report-exam-rounds.use-case';
import { OverviewQueryDto } from '../application/dto/overview-query.dto';
import {
  ExportCsvQueryDto,
  ReportQueryDto,
} from '../application/dto/report-query.dto';
import { JwtAuthGuard } from '../../../shared/guards/jwt-auth.guard';
import { RolesGuard } from '../../../shared/guards/roles.guard';
import { Roles } from '../../../shared/decorators/roles.decorator';
import { UserRole } from '../../auth/domain/enums/user-role.enum';
import { Response } from 'express';
import { ApiBearerAuth, ApiOkResponse } from '@nestjs/swagger';
import {
  ClassErrorPatternDto,
  DistributionReportDto,
  SystemOverviewDto,
} from './report-response.dto';

@Controller('reports')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
export class ReportingController {
  constructor(
    private readonly generateClassReportUseCase: GenerateClassReportUseCase,
    private readonly getClassErrorPatternsUseCase: GetClassErrorPatternsUseCase,
    private readonly exportCsvUseCase: ExportCsvUseCase,
    private readonly getSystemOverviewUseCase: GetSystemOverviewUseCase,
    private readonly listReportExamRoundsUseCase: ListReportExamRoundsUseCase,
  ) {}

  /** Tổng quan hệ thống cho Admin (F-29, S36); chỉ ADMIN, GV không xem được. */
  @Get('overview')
  @ApiOkResponse({ type: SystemOverviewDto })
  @Roles(UserRole.ADMIN)
  async getOverview(@Query() query: OverviewQueryDto) {
    return this.getSystemOverviewUseCase.execute(query.examRoundId);
  }

  /** Phân phối CEFR, có thể lọc theo kỳ thi (UCGV07, BR-13, S12). */
  @Get(['class-distribution', 'distribution'])
  @ApiOkResponse({ type: DistributionReportDto })
  @Roles(UserRole.TEACHER, UserRole.ADMIN)
  async getDistribution(@Query() query: ReportQueryDto) {
    return this.generateClassReportUseCase.execute(query.examRoundId);
  }

  /** Chủ đề sai phổ biến, có thể lọc theo kỳ thi (UCGV07, S12). */
  @Get('error-patterns')
  @ApiOkResponse({ type: ClassErrorPatternDto, isArray: true })
  @Roles(UserRole.TEACHER, UserRole.ADMIN)
  async getErrorPatterns(@Query() query: ReportQueryDto) {
    return this.getClassErrorPatternsUseCase.execute(query.examRoundId);
  }

  @Get('exam-rounds')
  @ApiOkResponse({
    schema: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'name'],
        properties: {
          id: { type: 'string', format: 'uuid' },
          name: { type: 'string' },
        },
      },
    },
  })
  @Roles(UserRole.TEACHER, UserRole.ADMIN)
  async getReportExamRounds() {
    return this.listReportExamRoundsUseCase.execute();
  }

  /** Xuất báo cáo thống kê ra tệp CSV (UCGV08, S12). */
  @Get('export-csv')
  @ApiOkResponse({
    content: { 'text/csv': { schema: { type: 'string', format: 'binary' } } },
    headers: { 'Content-Disposition': { schema: { type: 'string' } } },
  })
  @Roles(UserRole.TEACHER, UserRole.ADMIN)
  async exportCsv(@Query() query: ExportCsvQueryDto, @Res() res: Response) {
    const result = await this.exportCsvUseCase.execute(
      query.examRoundId,
      query.type,
    );

    const content = typeof result === 'string' ? result : result.content;
    const filename =
      typeof result === 'string'
        ? 'placement-test-report.csv'
        : result.filename;

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    );
    return res.send(content);
  }
}
