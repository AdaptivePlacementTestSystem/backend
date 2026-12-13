import { describe, it, expect, vi, beforeEach } from 'vitest';
import { RedisThrottlerStorage } from './redis-throttler.storage';

/** Redis giả lập tối thiểu: chỉ các lệnh mà ThrottlerStorage dùng. */
function fakeRedis(status = 'ready') {
  return {
    status,
    eval: vi.fn(),
    connect: vi.fn(),
    quit: vi.fn(),
  };
}

describe('RedisThrottlerStorage', () => {
  let storage: RedisThrottlerStorage;
  let redis: ReturnType<typeof fakeRedis>;
  let warn: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    redis = fakeRedis();
    storage = new RedisThrottlerStorage(redis as any);
    warn = vi.fn();
    (storage as any).logger.warn = warn;
  });

  describe('increment', () => {
    it('đếm hit và tính TTL theo giây, chưa vượt ngưỡng thì không khóa', async () => {
      redis.eval.mockResolvedValue([3, 1500] as [number, number]);

      const record = await storage.increment('1.2.3.4', 60000, 5, 0, 'login');

      expect(redis.eval).toHaveBeenCalledWith(
        expect.stringContaining('INCR'),
        1,
        'auth:throttle:login:1.2.3.4',
        60000,
      );
      expect(record).toEqual({
        totalHits: 3,
        timeToExpire: 2,
        isBlocked: false,
        timeToBlockExpire: 0,
      });
    });

    it('vượt ngưỡng: đánh dấu blocked và trả thời gian khóa bằng TTL còn lại', async () => {
      redis.eval.mockResolvedValue([6, 1200] as [number, number]);

      const record = await storage.increment('1.2.3.4', 60000, 5, 30, 'login');

      expect(record).toEqual({
        totalHits: 6,
        timeToExpire: 2,
        isBlocked: true,
        timeToBlockExpire: 2,
      });
    });

    it('làm tròn TTL lên để không trả về 0 giây khi còn dưới 1 giây', async () => {
      redis.eval.mockResolvedValue([1, 1] as [number, number]);

      const record = await storage.increment('key', 1000, 5, 0, 'login');

      expect(record.timeToExpire).toBe(1);
    });

    it('Redis chưa sẵn sàng: trả bản ghi không chặn, không gọi eval', async () => {
      redis.status = 'connecting';

      const record = await storage.increment('key', 1000, 5, 0, 'login');

      expect(record).toEqual({
        totalHits: 0,
        timeToExpire: 0,
        isBlocked: false,
        timeToBlockExpire: 0,
      });
      expect(redis.eval).not.toHaveBeenCalled();
    });

    it('Redis lỗi khi eval: fail-open và ghi cảnh báo', async () => {
      redis.eval.mockRejectedValue(new Error('redis down'));

      const record = await storage.increment('key', 1000, 5, 0, 'login');

      expect(record).toEqual({
        totalHits: 0,
        timeToExpire: 0,
        isBlocked: false,
        timeToBlockExpire: 0,
      });
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('redis down'));
    });
  });

  describe('vòng đời module', () => {
    it('onModuleInit kết nối khi client đang ở trạng thái wait', async () => {
      redis.status = 'wait';
      redis.connect.mockResolvedValue(undefined);

      await storage.onModuleInit();

      expect(redis.connect).toHaveBeenCalledTimes(1);
    });

    it('onModuleInit bỏ qua khi client đã kết nối sẵn', async () => {
      redis.status = 'ready';

      await storage.onModuleInit();

      expect(redis.connect).not.toHaveBeenCalled();
    });

    it('onModuleInit không làm sập app khi kết nối Redis thất bại', async () => {
      redis.status = 'wait';
      redis.connect.mockRejectedValue(new Error('ECONNREFUSED'));

      await expect(storage.onModuleInit()).resolves.toBeUndefined();
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('ECONNREFUSED'),
      );
    });

    it('onModuleDestroy đóng kết nối Redis', async () => {
      redis.quit.mockResolvedValue('OK');

      await storage.onModuleDestroy();

      expect(redis.quit).toHaveBeenCalledTimes(1);
    });

    it('onModuleDestroy nuốt lỗi khi đóng kết nối', async () => {
      redis.quit.mockRejectedValue(new Error('already closed'));

      await expect(storage.onModuleDestroy()).resolves.toBeUndefined();
    });
  });
});
