import { describe, it, expect, vi } from 'vitest';
import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { SendAcademicAdviceUseCase } from './send-academic-advice.use-case';
import { UserRole } from '../../../auth/domain/enums/user-role.enum';

describe('SendAcademicAdviceUseCase', () => {
  const makeUseCase = (overrides?: {
    student?: any;
    sender?: any;
    latest?: any;
    sendResult?: Promise<boolean>;
  }) => {
    const prisma = {
      user: {
        findUnique: vi
          .fn()
          .mockResolvedValueOnce(
            overrides?.student ?? {
              fullName: 'Nguyễn Văn An',
              email: 'an@student.edu.vn',
              studentProfile: { studentCode: '22110001' },
            },
          )
          .mockResolvedValueOnce(
            overrides?.sender ?? {
              fullName: 'Quản trị Hệ thống',
              email: 'admin@apt.edu.vn',
              role: UserRole.ADMIN,
            },
          ),
      },
    } as any;
    const profileRepo = {
      findLatestByStudentId: vi.fn().mockResolvedValue(
        overrides && 'latest' in overrides
          ? overrides.latest
          : {
              cefrLevel: 'B1',
              abilityEstimate: { theta: 0.42, standardError: 0.39 },
            },
      ),
    } as any;
    const mailPort = {
      sendAcademicAdvice: vi
        .fn()
        .mockImplementation(
          () => overrides?.sendResult ?? Promise.resolve(true),
        ),
    } as any;
    return {
      useCase: new SendAcademicAdviceUseCase(prisma, profileRepo, mailPort),
      mailPort,
    };
  };

  it('gửi email tư vấn thành công kèm thông tin CEFR và Reply-To người gửi', async () => {
    const { useCase, mailPort } = makeUseCase();
    const res = await useCase.execute('stu-1', 'adm-1', {
      subject: 'Tư vấn lộ trình B1 -> B2',
      message: 'Em nên ôn thêm phần ngữ pháp mệnh đề quan hệ.',
    });

    expect(res.sent).toBe(true);
    expect(res.to).toBe('an@student.edu.vn');
    expect(mailPort.sendAcademicAdvice).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'an@student.edu.vn',
        studentCode: '22110001',
        senderName: 'Quản trị Hệ thống',
        senderRoleLabel: 'Quản trị viên',
        senderEmail: 'admin@apt.edu.vn',
        latestSummary: { cefrLabel: 'B1', theta: 0.42, standardError: 0.39 },
      }),
    );
  });

  it('báo lỗi 400 nếu sinh viên chưa có email', async () => {
    const { useCase } = makeUseCase({
      student: {
        fullName: 'SV Không Email',
        email: '',
        studentProfile: { studentCode: '22110002' },
      },
    });
    await expect(
      useCase.execute('stu-2', 'adm-1', {
        subject: 'Tiêu đề',
        message: 'Nội dung',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('báo lỗi 503 khi SMTP gặp sự cố', async () => {
    const { useCase } = makeUseCase({
      sendResult: Promise.reject(new Error('SMTP down')),
    });
    await expect(
      useCase.execute('stu-1', 'adm-1', {
        subject: 'Tiêu đề',
        message: 'Nội dung',
      }),
    ).rejects.toThrow(ServiceUnavailableException);
  });
});
