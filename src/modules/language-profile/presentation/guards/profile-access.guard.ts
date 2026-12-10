import {
  Injectable,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { ProfileAccessPolicy } from '../../domain/policies/profile-access.policy';
import { PrismaProfileTargetLookup } from '../../infrastructure/persistence/prisma-profile-target.lookup';
import { UserRole } from '../../../auth/domain/enums/user-role.enum';

/**
 * ProfileAccessGuard — Guard kiểm tra RBAC cho hồ sơ năng lực (SRS Mục 15.4, Single-tenant v3.0).
 * Áp dụng cho các endpoint xem profile theo :studentCode.
 */
@Injectable()
export class ProfileAccessGuard implements CanActivate {
  constructor(private readonly targetLookup: PrismaProfileTargetLookup) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const user = request.user;
    const studentCode = request.params.studentCode;

    if (!user) {
      throw new ForbiddenException('Chưa xác thực danh tính');
    }

    if (studentCode === 'me') {
      // 'me' là định danh tự thân của sinh viên, không phải đường tắt cho GV/Admin (Q-06b).
      if (user.role !== UserRole.STUDENT) {
        throw new ForbiddenException(
          'Chỉ sinh viên mới có thể xem hồ sơ cá nhân',
        );
      }
      request.targetStudent = { userId: user.sub };
      return true;
    }

    const target = await this.targetLookup.findStudentByCode(studentCode);
    if (!target) {
      // QĐ #32: 404 thống nhất để không thể dò MSSV tồn tại.
      throw new NotFoundException('Không tìm thấy hồ sơ sinh viên');
    }

    const decision = ProfileAccessPolicy.canView(
      {
        userId: user.sub,
        role: user.role as UserRole,
      },
      target,
    );

    if (!decision.allowed) {
      // QĐ #32: SV xem hồ sơ SV khác cũng trả 404, không 403 (chống dò MSSV).
      throw new NotFoundException('Không tìm thấy hồ sơ sinh viên');
    }

    request.targetStudent = target;
    return true;
  }
}
