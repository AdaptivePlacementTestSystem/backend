import { UserRole } from '../enums/user-role.enum';

/** Role được phép là tài khoản trong bảng users (D-04): EDUZ_SERVICE chỉ là actor API Key, không phải User. */
export const ACCOUNT_ROLES: ReadonlyArray<UserRole> = [
  UserRole.STUDENT,
  UserRole.TEACHER,
  UserRole.ADMIN,
];

export class InvalidAccountRoleError extends Error {
  constructor(role: string) {
    super(
      `Role ${role} không được tạo thành tài khoản người dùng (EduZ xác thực bằng API Key)`,
    );
    this.name = 'InvalidAccountRoleError';
  }
}

export function assertAccountRole(role: string): void {
  if (!ACCOUNT_ROLES.includes(role as UserRole))
    throw new InvalidAccountRoleError(role);
}
