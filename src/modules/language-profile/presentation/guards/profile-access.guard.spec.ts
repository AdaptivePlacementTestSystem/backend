import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { ProfileAccessGuard } from './profile-access.guard';
import { UserRole } from '../../../auth/domain/enums/user-role.enum';

const NOT_FOUND_MESSAGE = 'Không tìm thấy hồ sơ sinh viên';
const ME_FORBIDDEN_MESSAGE = 'Chỉ sinh viên mới có thể xem hồ sơ cá nhân';

describe('ProfileAccessGuard (QĐ #32, Q-06b)', () => {
  let guard: ProfileAccessGuard;
  let targetLookup: any;

  beforeEach(() => {
    targetLookup = {
      findStudentByCode: vi.fn(),
    };
    guard = new ProfileAccessGuard(targetLookup);
  });

  function createMockContext(user: any, studentCode: string) {
    const request: any = {
      user,
      params: { studentCode },
    };
    return {
      switchToHttp: () => ({
        getRequest: () => request,
      }),
      request,
    };
  }

  async function expectHttpError(
    promise: Promise<unknown>,
    type: typeof ForbiddenException | typeof NotFoundException,
    message: string,
  ) {
    const error = await promise.then(
      () => null,
      (err) => err,
    );
    expect(error).toBeInstanceOf(type);
    expect((error as any).getResponse()).toMatchObject({ message });
    return error;
  }

  describe("studentCode === 'me'", () => {
    it('cho phép STUDENT xem hồ sơ của chính mình', async () => {
      const ctx = createMockContext(
        { sub: 'student-uuid-1', role: UserRole.STUDENT },
        'me',
      );

      await expect(guard.canActivate(ctx as any)).resolves.toBe(true);
      expect(ctx.request.targetStudent).toEqual({ userId: 'student-uuid-1' });
      expect(targetLookup.findStudentByCode).not.toHaveBeenCalled();
    });

    it.each([UserRole.TEACHER, UserRole.ADMIN, UserRole.EDUZ_SERVICE])(
      'chặn %s dùng "me" với 403 (chỉ sinh viên mới có hồ sơ cá nhân)',
      async (role) => {
        const ctx = createMockContext({ sub: 'user-1', role }, 'me');

        await expectHttpError(
          guard.canActivate(ctx as any),
          ForbiddenException,
          ME_FORBIDDEN_MESSAGE,
        );
        expect(ctx.request.targetStudent).toBeUndefined();
        expect(targetLookup.findStudentByCode).not.toHaveBeenCalled();
      },
    );
  });

  it('quăng ForbiddenException nếu chưa xác thực (thiếu request.user)', async () => {
    const ctx = createMockContext(null, 'SV001');

    await expectHttpError(
      guard.canActivate(ctx as any),
      ForbiddenException,
      'Chưa xác thực danh tính',
    );
  });

  it('MSSV không tồn tại: 404 với thông điệp thống nhất', async () => {
    targetLookup.findStudentByCode.mockResolvedValue(null);
    const ctx = createMockContext(
      { sub: 'admin-uuid', role: UserRole.ADMIN },
      'UNKNOWN_CODE',
    );

    const error = await expectHttpError(
      guard.canActivate(ctx as any),
      NotFoundException,
      NOT_FOUND_MESSAGE,
    );
    expect((error as any).getStatus()).toBe(404);
  });

  it('STUDENT xem MSSV của sinh viên khác: 404 (không phải 403) theo QĐ #32', async () => {
    targetLookup.findStudentByCode.mockResolvedValue({
      userId: 'student-uuid-b',
      studentCode: 'SV002',
    });
    const ctx = createMockContext(
      { sub: 'student-uuid-a', role: UserRole.STUDENT },
      'SV002',
    );

    const error = await expectHttpError(
      guard.canActivate(ctx as any),
      NotFoundException,
      NOT_FOUND_MESSAGE,
    );
    expect((error as any).getStatus()).toBe(404);
    expect(ctx.request.targetStudent).toBeUndefined();
  });

  it('STUDENT xem đúng MSSV của chính mình: cho phép', async () => {
    targetLookup.findStudentByCode.mockResolvedValue({
      userId: 'student-uuid-a',
      studentCode: 'SV001',
    });
    const ctx = createMockContext(
      { sub: 'student-uuid-a', role: UserRole.STUDENT },
      'SV001',
    );

    await expect(guard.canActivate(ctx as any)).resolves.toBe(true);
    expect(ctx.request.targetStudent).toEqual({
      userId: 'student-uuid-a',
      studentCode: 'SV001',
    });
  });

  it.each([UserRole.TEACHER, UserRole.ADMIN, UserRole.EDUZ_SERVICE])(
    'cho phép %s xem hồ sơ của sinh viên hợp lệ',
    async (role) => {
      targetLookup.findStudentByCode.mockResolvedValue({
        userId: 'student-uuid-b',
        studentCode: 'SV002',
      });
      const ctx = createMockContext({ sub: 'actor-1', role }, 'SV002');

      await expect(guard.canActivate(ctx as any)).resolves.toBe(true);
      expect(ctx.request.targetStudent).toEqual({
        userId: 'student-uuid-b',
        studentCode: 'SV002',
      });
    },
  );
});
