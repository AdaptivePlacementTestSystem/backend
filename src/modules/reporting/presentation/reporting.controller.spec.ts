import { describe, it, expect, vi } from 'vitest';
import { ValidationPipe } from '@nestjs/common';
import { ROLES_KEY } from '../../../shared/decorators/roles.decorator';
import { UserRole } from '../../auth/domain/enums/user-role.enum';
import { ReportingController } from './reporting.controller';
import { OverviewQueryDto } from '../application/dto/overview-query.dto';
import {
  ExportCsvQueryDto,
  ReportQueryDto,
} from '../application/dto/report-query.dto';

const pipe = new ValidationPipe({
  whitelist: true,
  transform: true,
  forbidNonWhitelisted: true,
});

/** Lấy handler mà không tham chiếu unbound method (tránh cảnh báo oxlint). */
const handler = (name: keyof ReportingController) =>
  Object.getOwnPropertyDescriptor(ReportingController.prototype, name)?.value;

function createController(overrides: Record<string, any> = {}) {
  const deps = {
    generateClassReport: { execute: vi.fn().mockResolvedValue({}) },
    getClassErrorPatterns: { execute: vi.fn().mockResolvedValue([]) },
    exportCsv: {
      execute: vi.fn().mockResolvedValue({ filename: 'r.csv', content: 'x' }),
    },
    getSystemOverview: { execute: vi.fn().mockResolvedValue({}) },
    listReportExamRounds: { execute: vi.fn().mockResolvedValue([]) },
    ...overrides,
  };
  const controller = new ReportingController(
    deps.generateClassReport as any,
    deps.getClassErrorPatterns as any,
    deps.exportCsv as any,
    deps.getSystemOverview as any,
    deps.listReportExamRounds as any,
  );
  return { controller, deps };
}

describe('ReportingController', () => {
  it('phân quyền: tổng quan chỉ ADMIN, các báo cáo mở cho TEACHER và ADMIN', () => {
    expect(Reflect.getMetadata(ROLES_KEY, handler('getOverview'))).toEqual([
      UserRole.ADMIN,
    ]);
    for (const name of [
      'getDistribution',
      'getErrorPatterns',
      'getReportExamRounds',
      'exportCsv',
    ] as const) {
      expect(Reflect.getMetadata(ROLES_KEY, handler(name))).toEqual([
        UserRole.TEACHER,
        UserRole.ADMIN,
      ]);
    }
  });

  it('không còn inject PrismaService hay GetErrorPatternsUseCase (số dependency = 5)', () => {
    // Đếm tham số constructor: gen report, error patterns, export csv, overview, list rounds.
    expect(ReportingController.length).toBe(5);
  });

  it('chuyển examRoundId sang use-case overview', async () => {
    const { controller, deps } = createController();

    await controller.getOverview({ examRoundId: 'r-1' });
    await controller.getOverview({});

    expect(deps.getSystemOverview.execute).toHaveBeenNthCalledWith(1, 'r-1');
    expect(deps.getSystemOverview.execute).toHaveBeenNthCalledWith(
      2,
      undefined,
    );
  });

  it('chuyển examRoundId sang use-case distribution và error patterns', async () => {
    const { controller, deps } = createController();

    await controller.getDistribution({ examRoundId: 'r-1' });
    await controller.getErrorPatterns({ examRoundId: 'r-2' });

    expect(deps.generateClassReport.execute).toHaveBeenCalledWith('r-1');
    expect(deps.getClassErrorPatterns.execute).toHaveBeenCalledWith('r-2');
  });

  it('gọi ListReportExamRoundsUseCase thay vì PrismaService', async () => {
    const { controller, deps } = createController({
      listReportExamRounds: {
        execute: vi.fn().mockResolvedValue([{ id: 'r-1', name: 'Kỳ 1' }]),
      },
    });

    const result = await controller.getReportExamRounds();

    expect(deps.listReportExamRounds.execute).toHaveBeenCalledTimes(1);
    expect(result).toEqual([{ id: 'r-1', name: 'Kỳ 1' }]);
  });

  it('exportCsv chuyển examRoundId và type xuống use-case', async () => {
    const { controller, deps } = createController();
    const res = { setHeader: vi.fn(), send: vi.fn() };

    await controller.exportCsv(
      { examRoundId: 'r-9', type: 'distribution' },
      res as any,
    );

    expect(deps.exportCsv.execute).toHaveBeenCalledWith('r-9', 'distribution');
    expect(res.setHeader).toHaveBeenCalledWith(
      'Content-Type',
      'text/csv; charset=utf-8',
    );
    expect(res.send).toHaveBeenCalledWith('x');
  });

  it('examRoundId phải là UUID; chuỗi rỗng coi như không lọc', async () => {
    const run = (value: unknown) =>
      pipe.transform(value, { type: 'query', metatype: ReportQueryDto });

    await expect(run({})).resolves.toBeInstanceOf(ReportQueryDto);
    await expect(
      run({ examRoundId: '3f2b8a52-6c1d-4f8e-9a57-1b2c3d4e5f60' }),
    ).resolves.toBeInstanceOf(ReportQueryDto);
    await expect(run({ examRoundId: '' })).resolves.toMatchObject({
      examRoundId: undefined,
    });
    await expect(run({ examRoundId: 'khong-phai-uuid' })).rejects.toBeDefined();
    await expect(run({ other: 1 })).rejects.toBeDefined();
  });

  it('ExportCsvQueryDto validate UUID và enum type', async () => {
    const run = (value: unknown) =>
      pipe.transform(value, { type: 'query', metatype: ExportCsvQueryDto });

    await expect(run({ type: 'profiles' })).resolves.toBeInstanceOf(
      ExportCsvQueryDto,
    );
    await expect(run({ type: 'distribution' })).resolves.toBeInstanceOf(
      ExportCsvQueryDto,
    );
    await expect(run({ type: 'khac' })).rejects.toBeDefined();
    await expect(run({ examRoundId: 'sai-uuid' })).rejects.toBeDefined();
  });

  it('OverviewQueryDto vẫn validate UUID như cũ', async () => {
    const run = (value: unknown) =>
      pipe.transform(value, { type: 'query', metatype: OverviewQueryDto });

    await expect(run({})).resolves.toBeInstanceOf(OverviewQueryDto);
    await expect(
      run({ examRoundId: '3f2b8a52-6c1d-4f8e-9a57-1b2c3d4e5f60' }),
    ).resolves.toBeInstanceOf(OverviewQueryDto);
    await expect(run({ examRoundId: 'khong-phai-uuid' })).rejects.toBeDefined();
    await expect(run({ other: 1 })).rejects.toBeDefined();
  });
});
