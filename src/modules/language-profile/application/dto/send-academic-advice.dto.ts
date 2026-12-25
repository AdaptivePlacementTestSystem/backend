import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class SendAcademicAdviceDto {
  @ApiProperty({
    description: 'Tiêu đề thư tư vấn học thuật',
    maxLength: 160,
    example: 'Tư vấn lộ trình cải thiện tiếng Anh sau kỳ thi xếp lớp',
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: 'Tiêu đề thư không được để trống.' })
  @MaxLength(160, { message: 'Tiêu đề tối đa 160 ký tự.' })
  subject!: string;

  @ApiProperty({
    description: 'Nội dung thư tư vấn học thuật gửi tới sinh viên',
    maxLength: 4000,
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: 'Nội dung tư vấn không được để trống.' })
  @MaxLength(4000, { message: 'Nội dung tư vấn tối đa 4000 ký tự.' })
  message!: string;
}

export class SendAcademicAdviceResponseDto {
  @ApiProperty({ example: true })
  sent!: boolean;

  @ApiProperty({ example: 'student@apt.edu.vn' })
  to!: string;

  @ApiProperty({ example: '2026-12-25T12:00:00.000Z' })
  sentAt!: string;
}
