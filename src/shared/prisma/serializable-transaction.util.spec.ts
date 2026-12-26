import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import {
  isSerializationConflict,
  runSerializableTransaction,
} from './serializable-transaction.util';

function makeP2034() {
  return new Prisma.PrismaClientKnownRequestError(
    'Transaction failed due to a write conflict or a deadlock.',
    { code: 'P2034', clientVersion: '6.4.1' },
  );
}

describe('runSerializableTransaction', () => {
  it('nhận diện đúng lỗi xung đột tuần tự hóa Prisma P2034', () => {
    expect(isSerializationConflict(makeP2034())).toBe(true);
    expect(
      isSerializationConflict(
        new Prisma.PrismaClientKnownRequestError('Unique', {
          code: 'P2002',
          clientVersion: '6.4.1',
        }),
      ),
    ).toBe(false);
    expect(isSerializationConflict(new Error('other'))).toBe(false);
  });

  it('tự thử lại khi gặp P2034 và trả kết quả nếu lần sau thành công', async () => {
    const $transaction = vi
      .fn()
      .mockRejectedValueOnce(makeP2034())
      .mockRejectedValueOnce(makeP2034())
      .mockResolvedValueOnce({ reassigned: 1 });

    const result = await runSerializableTransaction(
      { $transaction } as never,
      async () => ({ reassigned: 1 }),
      { maxRetries: 2, baseDelayMs: 0 },
    );

    expect(result).toEqual({ reassigned: 1 });
    expect($transaction).toHaveBeenCalledTimes(3);
  });

  it('ném ConflictException (409) tiếng Việt khi hết lượt thử lại P2034', async () => {
    const $transaction = vi.fn().mockRejectedValue(makeP2034());

    await expect(
      runSerializableTransaction(
        { $transaction } as never,
        async () => 'never',
        {
          maxRetries: 2,
          baseDelayMs: 0,
          conflictMessage: 'Lô đã thay đổi; vui lòng thử lại.',
        },
      ),
    ).rejects.toThrow(
      new ConflictException('Lô đã thay đổi; vui lòng thử lại.'),
    );
    expect($transaction).toHaveBeenCalledTimes(3);
  });

  it('không thử lại với lỗi nghiệp vụ khác (ví dụ BadRequestException)', async () => {
    const $transaction = vi
      .fn()
      .mockRejectedValue(new BadRequestException('Dữ liệu không hợp lệ'));

    await expect(
      runSerializableTransaction(
        { $transaction } as never,
        async () => 'never',
        { maxRetries: 2, baseDelayMs: 0 },
      ),
    ).rejects.toThrow(BadRequestException);
    expect($transaction).toHaveBeenCalledTimes(1);
  });
});
