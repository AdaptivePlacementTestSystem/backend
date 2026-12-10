import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request } from 'express';
import { AuthController } from './auth.controller';

describe('AuthController', () => {
  let controller: AuthController;
  let loginUseCase: any;
  let changePasswordUseCase: any;
  let forgotPasswordUseCase: any;
  let resetPasswordUseCase: any;
  let prisma: any;
  let loginFailureLimiter: any;

  const jwtUser = {
    sub: 'u-1',
    email: 'jwt@b.com',
    role: 'STUDENT',
    mustChangePassword: false,
  };

  beforeEach(() => {
    loginUseCase = {
      execute: vi.fn().mockResolvedValue({
        accessToken: 'jwt-token',
        user: { id: 'u-1', email: 'a@b.com', fullName: 'A', role: 'STUDENT' },
      }),
    };
    changePasswordUseCase = {
      execute: vi.fn().mockResolvedValue({ accessToken: 'new-token' }),
    };
    forgotPasswordUseCase = {
      execute: vi.fn().mockResolvedValue({ success: true }),
    };
    resetPasswordUseCase = { execute: vi.fn().mockResolvedValue(undefined) };
    prisma = { user: { findUnique: vi.fn() } };
    loginFailureLimiter = {
      run: vi.fn(async (_ip: string, action: () => Promise<unknown>) =>
        action(),
      ),
    };
    controller = new AuthController(
      loginUseCase,
      changePasswordUseCase,
      forgotPasswordUseCase,
      resetPasswordUseCase,
      prisma,
      loginFailureLimiter,
    );
  });

  describe('login', () => {
    it('chạy use case qua bộ đếm thất bại theo IP của request', async () => {
      const dto = { email: 'a@b.com', password: 'Right@Pass1' };
      const req = { ip: '1.2.3.4' } as Request;

      const result = await controller.login(dto, req);

      expect(loginFailureLimiter.run).toHaveBeenCalledWith(
        '1.2.3.4',
        expect.any(Function),
      );
      expect(loginUseCase.execute).toHaveBeenCalledWith(dto);
      expect(result.accessToken).toBe('jwt-token');
    });

    it('dùng IP "unknown" khi request không có địa chỉ', async () => {
      await controller.login(
        { email: 'a@b.com', password: 'Right@Pass1' },
        {} as Request,
      );

      expect(loginFailureLimiter.run).toHaveBeenCalledWith(
        'unknown',
        expect.any(Function),
      );
    });

    it('lỗi từ use case được lan ra ngoài (để limiter đếm lần sai)', async () => {
      loginUseCase.execute.mockRejectedValue(new Error('invalid'));

      await expect(
        controller.login({ email: 'a@b.com', password: 'wrong' }, {
          ip: '1.2.3.4',
        } as Request),
      ).rejects.toThrow('invalid');
    });
  });

  describe('getProfile', () => {
    it('trả hồ sơ đầy đủ từ DB, gồm mã sinh viên', async () => {
      prisma.user.findUnique.mockResolvedValue({
        email: 'a@b.com',
        fullName: 'Nguyễn Văn A',
        role: 'STUDENT',
        mustChangePassword: true,
        studentProfile: { studentCode: '20110001' },
        teacherProfile: null,
      });

      await expect(controller.getProfile(jwtUser)).resolves.toEqual({
        id: 'u-1',
        email: 'a@b.com',
        fullName: 'Nguyễn Văn A',
        role: 'STUDENT',
        studentCode: '20110001',
        teacherCode: null,
        mustChangePassword: true,
      });
      expect(prisma.user.findUnique).toHaveBeenCalledWith({
        where: { id: 'u-1' },
        include: { studentProfile: true, teacherProfile: true },
      });
    });

    it('trả mã giảng viên cho tài khoản giảng viên', async () => {
      prisma.user.findUnique.mockResolvedValue({
        email: 'gv@b.com',
        fullName: 'Trần Thị B',
        role: 'TEACHER',
        mustChangePassword: false,
        studentProfile: null,
        teacherProfile: { teacherCode: 'GV001' },
      });

      const profile = await controller.getProfile({
        ...jwtUser,
        role: 'TEACHER',
      });

      expect(profile.teacherCode).toBe('GV001');
      expect(profile.studentCode).toBeNull();
    });

    it('user biến mất khỏi DB: trả thông tin tối thiểu từ token', async () => {
      prisma.user.findUnique.mockResolvedValue(null);

      await expect(controller.getProfile(jwtUser)).resolves.toEqual({
        id: 'u-1',
        email: 'jwt@b.com',
        fullName: '',
        role: 'STUDENT',
        studentCode: null,
        teacherCode: null,
        mustChangePassword: false,
      });
    });
  });

  describe('changePassword', () => {
    it('chuyển userId và DTO cho use case', async () => {
      const dto = {
        currentPassword: 'Old@Pass1',
        newPassword: 'New@Pass1',
      };

      const result = await controller.changePassword(jwtUser, dto);

      expect(changePasswordUseCase.execute).toHaveBeenCalledWith('u-1', dto);
      expect(result).toEqual({ accessToken: 'new-token' });
    });
  });

  describe('forgotPassword', () => {
    it('chuyển DTO cho use case và trả kết quả', async () => {
      const dto = { email: 'a@b.com' };

      await expect(controller.forgotPassword(dto)).resolves.toEqual({
        success: true,
      });
      expect(forgotPasswordUseCase.execute).toHaveBeenCalledWith(dto);
    });
  });

  describe('resetPassword', () => {
    it('chờ use case hoàn tất và trả void', async () => {
      const dto = { email: 'a@b.com', otp: '123456', newPassword: 'New@Pass1' };

      await expect(controller.resetPassword(dto)).resolves.toBeUndefined();
      expect(resetPasswordUseCase.execute).toHaveBeenCalledWith(dto);
    });
  });
});
