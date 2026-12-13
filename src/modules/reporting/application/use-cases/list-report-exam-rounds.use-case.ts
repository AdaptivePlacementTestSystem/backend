import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../../shared/prisma/prisma.service';

/**
 * Danh sách kỳ thi cho bộ lọc báo cáo (UCGV07/UCGV08).
 * Tách khỏi ReportingController để Controller không inject PrismaService (Clean Architecture).
 */
@Injectable()
export class ListReportExamRoundsUseCase {
  constructor(private readonly prisma: PrismaService) {}

  async execute(): Promise<Array<{ id: string; name: string }>> {
    return this.prisma.examRound.findMany({
      select: { id: true, name: true },
      orderBy: { opensAt: 'desc' },
    });
  }
}
