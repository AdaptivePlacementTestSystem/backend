import { describe, it, expect, vi, beforeEach } from 'vitest';
import { UnauthorizedException } from '@nestjs/common';
import { VerifyTokenUseCase } from './verify-token.use-case';
import { UserEntity } from '../../domain/entities/user.entity';
import { UserRole } from '../../domain/enums/user-role.enum';

describe('VerifyTokenUseCase', () => {
  let useCase: VerifyTokenUseCase;
  let userRepository: any;
  let jwtProvider: any;
  let user: UserEntity;

  beforeEach(() => {
    user = new UserEntity(
      'u-1',
      'a@b.com',
      'Nguyễn Văn A',
      UserRole.STUDENT,
      'hash',
    );
    userRepository = { findById: vi.fn().mockResolvedValue(user) };
    jwtProvider = {
      verifyToken: vi.fn().mockReturnValue({
        sub: 'u-1',
        email: 'a@b.com',
        role: 'STUDENT',
      }),
    };
    useCase = new VerifyTokenUseCase(userRepository, jwtProvider);
  });

  it('token hợp lệ: trả user mới nhất từ repository', async () => {
    await expect(useCase.execute('valid-token')).resolves.toBe(user);
    expect(jwtProvider.verifyToken).toHaveBeenCalledWith('valid-token');
    expect(userRepository.findById).toHaveBeenCalledWith('u-1');
  });

  it('token không giải mã được (null) bị từ chối 401', async () => {
    jwtProvider.verifyToken.mockReturnValueOnce(null);

    await expect(useCase.execute('bad-token')).rejects.toThrow(
      UnauthorizedException,
    );
    expect(userRepository.findById).not.toHaveBeenCalled();
  });

  it('payload thiếu sub bị từ chối 401', async () => {
    jwtProvider.verifyToken.mockReturnValueOnce({
      email: 'a@b.com',
      role: 'STUDENT',
    });

    const error = await useCase.execute('bad-token').catch((e) => e);

    expect(error).toBeInstanceOf(UnauthorizedException);
    expect(error.getResponse()).toMatchObject({
      message: 'Token không hợp lệ',
    });
    expect(userRepository.findById).not.toHaveBeenCalled();
  });

  it('user không còn trong DB bị từ chối 401', async () => {
    userRepository.findById.mockResolvedValueOnce(null);

    const error = await useCase.execute('valid-token').catch((e) => e);

    expect(error).toBeInstanceOf(UnauthorizedException);
    expect(error.getResponse()).toMatchObject({
      message: 'Người dùng không tồn tại',
    });
  });

  it('vẫn trả user khi tài khoản bị khóa (việc chặn do JwtStrategy đảm nhận)', async () => {
    const inactive = new UserEntity(
      'u-2',
      'b@c.com',
      'Trần Thị B',
      UserRole.TEACHER,
      'hash',
      null,
      null,
      false,
      false,
    );
    userRepository.findById.mockResolvedValueOnce(inactive);

    await expect(useCase.execute('valid-token')).resolves.toBe(inactive);
  });
});
