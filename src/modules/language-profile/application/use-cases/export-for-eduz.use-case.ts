import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EAP_GRID_POINTS } from '../../../../shared/constants/eap-grid';
import { PrismaLanguageProfileRepository } from '../../infrastructure/persistence/prisma-language-profile.repository';
import {
  buildEduZProfileV1,
  EduZLanguageProfileV1,
  EduZProfileMapperDefaults,
} from '../mappers/eduz-profile.mapper';

@Injectable()
export class ExportForEduZUseCase {
  constructor(
    private readonly profileRepository: PrismaLanguageProfileRepository,
    @Optional() private readonly configService?: ConfigService,
  ) {}

  async execute(
    studentId: string,
    studentCode: string,
  ): Promise<EduZLanguageProfileV1> {
    const profile =
      await this.profileRepository.findLatestByStudentId(studentId);
    if (!profile) {
      throw new NotFoundException('Không tìm thấy hồ sơ năng lực để xuất');
    }

    return buildEduZProfileV1(profile, studentCode, this.mapperDefaults());
  }

  /** Giá trị CAT/ngân hàng câu hỏi dùng để backfill bản ghi cũ thiếu metadata. */
  private mapperDefaults(): EduZProfileMapperDefaults {
    return {
      thetaInit: this.configService?.get<number>('cat.thetaInit') ?? -0.5,
      quadraturePoints: EAP_GRID_POINTS,
      priorMean: this.configService?.get<number>('cat.priorMean') ?? 0,
      priorVariance: this.configService?.get<number>('cat.priorVariance') ?? 1,
      itemBankVersion:
        this.configService?.get<string>('eduz.itemBankVersion') ?? '1.0.0',
    };
  }
}
