import { describe, it, expect } from 'vitest';
import { UserEntity } from './user.entity';
import { UserRole } from '../enums/user-role.enum';
import { AuthProviderType } from '../enums/auth-provider-type.enum';

describe('UserEntity', () => {
  it('gán giá trị mặc định an toàn cho tài khoản nội bộ', () => {
    const user = new UserEntity(
      'u-1',
      'a@b.com',
      'Nguyễn Văn A',
      UserRole.STUDENT,
    );

    expect(user.passwordHash).toBeNull();
    expect(user.authProvider).toBeNull();
    expect(user.externalId).toBeNull();
    expect(user.mustChangePassword).toBe(false);
    expect(user.isActive).toBe(true);
    expect(user.passwordChangedAt).toBeNull();
    expect(user.createdAt).toBeInstanceOf(Date);
  });

  it('giữ nguyên toàn bộ tham số truyền vào', () => {
    const changedAt = new Date('2026-02-01T00:00:00.000Z');
    const createdAt = new Date('2026-01-01T00:00:00.000Z');
    const user = new UserEntity(
      'u-2',
      'b@c.com',
      'Trần Thị B',
      UserRole.TEACHER,
      'argon2-hash',
      AuthProviderType.GOOGLE,
      'google-123',
      true,
      false,
      changedAt,
      createdAt,
    );

    expect(user).toMatchObject({
      id: 'u-2',
      email: 'b@c.com',
      fullName: 'Trần Thị B',
      role: UserRole.TEACHER,
      passwordHash: 'argon2-hash',
      authProvider: AuthProviderType.GOOGLE,
      externalId: 'google-123',
      mustChangePassword: true,
      isActive: false,
      passwordChangedAt: changedAt,
      createdAt,
    });
  });

  it('isAdmin chỉ đúng với vai trò ADMIN', () => {
    expect(new UserEntity('u', 'e', 'n', UserRole.ADMIN).isAdmin()).toBe(true);
    expect(new UserEntity('u', 'e', 'n', UserRole.TEACHER).isAdmin()).toBe(
      false,
    );
    expect(new UserEntity('u', 'e', 'n', UserRole.STUDENT).isAdmin()).toBe(
      false,
    );
  });

  it('isTeacher chỉ đúng với vai trò TEACHER', () => {
    expect(new UserEntity('u', 'e', 'n', UserRole.TEACHER).isTeacher()).toBe(
      true,
    );
    expect(new UserEntity('u', 'e', 'n', UserRole.ADMIN).isTeacher()).toBe(
      false,
    );
    expect(new UserEntity('u', 'e', 'n', UserRole.STUDENT).isTeacher()).toBe(
      false,
    );
  });

  it('isStudent chỉ đúng với vai trò STUDENT', () => {
    expect(new UserEntity('u', 'e', 'n', UserRole.STUDENT).isStudent()).toBe(
      true,
    );
    expect(new UserEntity('u', 'e', 'n', UserRole.TEACHER).isStudent()).toBe(
      false,
    );
    expect(new UserEntity('u', 'e', 'n', UserRole.ADMIN).isStudent()).toBe(
      false,
    );
  });
});
