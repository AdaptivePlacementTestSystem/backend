import { describe, it, expect, vi, beforeEach } from 'vitest';
import { JwtProvider, JwtTokenPayload } from './jwt.provider';

describe('JwtProvider', () => {
  let jwtService: {
    sign: ReturnType<typeof vi.fn>;
    verify: ReturnType<typeof vi.fn>;
  };
  let provider: JwtProvider;

  const payload: JwtTokenPayload = {
    sub: 'u-1',
    email: 'a@b.com',
    role: 'STUDENT',
  };

  beforeEach(() => {
    jwtService = {
      sign: vi.fn().mockReturnValue('signed-token'),
      verify: vi.fn().mockReturnValue(payload),
    };
    provider = new JwtProvider(jwtService as any);
  });

  it('generateToken ký đúng payload qua JwtService', () => {
    expect(provider.generateToken(payload)).toBe('signed-token');
    expect(jwtService.sign).toHaveBeenCalledWith(payload);
  });

  it('verifyToken xác thực token và trả payload đã giải mã', () => {
    expect(provider.verifyToken('signed-token')).toEqual(payload);
    expect(jwtService.verify).toHaveBeenCalledWith('signed-token');
  });

  it('verifyToken để lỗi của JwtService lan ra ngoài (token hỏng/hết hạn)', () => {
    jwtService.verify.mockImplementationOnce(() => {
      throw new Error('jwt expired');
    });

    expect(() => provider.verifyToken('bad-token')).toThrow('jwt expired');
  });
});
