import { describe, it, expect } from 'vitest';
import { HttpException, HttpStatus } from '@nestjs/common';
import { ErrorCode } from '@apt/shared-types';
import { AuthThrottlerGuard } from './auth-throttler.guard';

describe('AuthThrottlerGuard', () => {
  const guard = new AuthThrottlerGuard({} as any, {} as any, {} as any);
  const context = {} as any;

  const throwDetail = (detail: {
    timeToBlockExpire: number;
    timeToExpire: number;
  }) => {
    try {
      (guard as any).throwThrottlingException(context, detail);
      expect.unreachable('phải ném HttpException 429');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpException);
      return error as HttpException;
    }
  };

  it('trả 429 kèm mã RATE_LIMITED theo định dạng chuẩn của API', () => {
    const error = throwDetail({ timeToBlockExpire: 30, timeToExpire: 12 });

    expect(error.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
    expect(error.getResponse()).toEqual({
      code: ErrorCode.RATE_LIMITED,
      message: 'Bạn thao tác quá nhanh. Vui lòng thử lại sau 30 giây.',
    });
  });

  it('không có thời gian khóa thì dùng thời gian hết hạn của cửa sổ', () => {
    const error = throwDetail({ timeToBlockExpire: 0, timeToExpire: 42 });

    expect(error.getResponse()).toMatchObject({
      message: 'Bạn thao tác quá nhanh. Vui lòng thử lại sau 42 giây.',
    });
  });
});
