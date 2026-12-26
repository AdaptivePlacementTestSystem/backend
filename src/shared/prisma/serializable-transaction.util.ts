import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { PrismaService } from './prisma.service';

export interface SerializableTransactionOptions {
  maxRetries?: number;
  conflictMessage?: string;
  baseDelayMs?: number;
}

export function isSerializationConflict(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2034'
  );
}

/**
 * Chạy transaction PostgreSQL mức `Serializable` kèm tự thử lại khi gặp xung đột
 * tuần tự hóa (`P2034` / SQLSTATE 40001). Nếu vẫn xung đột sau khi hết lượt thử lại,
 * chuyển thành HTTP 409 (`ConflictException`) thay vì văng 500 Internal Server Error.
 */
export async function runSerializableTransaction<T>(
  prisma: Pick<PrismaService, '$transaction'>,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
  options: SerializableTransactionOptions = {},
): Promise<T> {
  const maxRetries = Math.max(0, options.maxRetries ?? 2);
  const conflictMessage =
    options.conflictMessage ??
    'Dữ liệu lô câu hỏi đang được cập nhật đồng thời; vui lòng thử lại.';
  const baseDelayMs = Math.max(0, options.baseDelayMs ?? 25);

  for (let attempt = 0; ; attempt += 1) {
    try {
      return await prisma.$transaction(fn, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      });
    } catch (error) {
      if (!isSerializationConflict(error)) throw error;
      if (attempt >= maxRetries) {
        throw new ConflictException(conflictMessage);
      }
      if (baseDelayMs > 0) {
        await new Promise((resolve) =>
          setTimeout(resolve, baseDelayMs * (attempt + 1)),
        );
      }
    }
  }
}
