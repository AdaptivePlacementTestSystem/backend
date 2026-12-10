import { Transform } from 'class-transformer';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, IsUUID } from 'class-validator';

/** Chuỗi rỗng do UI gửi lên được coi là "không lọc" thay vì 400. */
const emptyToUndefined = ({ value }: { value: unknown }) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

/** Query lọc báo cáo theo kỳ thi; `examRoundId` phải là UUID hợp lệ nếu có. */
export class ReportQueryDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @Transform(emptyToUndefined)
  @IsUUID()
  examRoundId?: string;
}

/** Query xuất CSV: thêm loại báo cáo (`profiles` mặc định). */
export class ExportCsvQueryDto extends ReportQueryDto {
  @ApiPropertyOptional({ enum: ['profiles', 'distribution'] })
  @IsOptional()
  @IsString()
  @IsIn(['profiles', 'distribution'])
  type?: 'profiles' | 'distribution';
}
