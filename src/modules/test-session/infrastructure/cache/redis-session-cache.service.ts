import {
  Injectable,
  Logger,
  OnModuleInit,
  OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import Redis from 'ioredis';
import { Skill } from '../../../item-bank/domain/enums/skill.enum';

export type SessionState = 'READY_FOR_NEXT' | 'WAITING_FOR_ANSWER';

export interface SessionCacheState {
  state: SessionState;
  currentItemId: string | null;
  theta: number;
  se: number;
  lastSkillPicked: Skill | null;
  itemsAdministered: string[];
  lastUpdated: string;
}

/**
 * RedisSessionCacheService — quản lý SessionCacheState trên Redis.
 * SRS Mục 15.5: State machine chống race condition (double submit / spam refresh)
 * TTL: 7200s (2 giờ)
 */
@Injectable()
export class RedisSessionCacheService implements OnModuleInit, OnModuleDestroy {
  private redis: Redis;
  private readonly logger = new Logger(RedisSessionCacheService.name);
  private readonly ttlSeconds: number;
  /** Khóa dự phòng trong tiến trình khi Redis không dùng được (staging 1 instance). */
  private readonly localLocks = new Map<string, string>();

  constructor(private readonly configService: ConfigService) {
    this.ttlSeconds =
      this.configService.get<number>('redis.ttlSeconds') ?? 7200;
  }

  onModuleInit() {
    const host = this.configService.get<string>('redis.host') ?? 'localhost';
    const port = this.configService.get<number>('redis.port') ?? 6379;
    this.redis = new Redis({
      host,
      port,
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      retryStrategy: () => null,
    });
    this.redis.on('error', () => {});

    this.redis.connect().catch((err) => {
      this.logger.warn(
        `Không thể kết nối Redis tại ${host}:${port}. Chạy ở chế độ fallback memory/DB: ${err.message}`,
      );
    });
  }

  async onModuleDestroy() {
    if (this.redis) {
      await this.redis.quit().catch(() => {});
    }
  }

  private getKey(sessionId: string): string {
    return `session:${sessionId}:state`;
  }

  async getState(sessionId: string): Promise<SessionCacheState | null> {
    try {
      const data = await this.redis.get(this.getKey(sessionId));
      return data ? JSON.parse(data) : null;
    } catch {
      return null;
    }
  }

  async setState(sessionId: string, state: SessionCacheState): Promise<void> {
    try {
      await this.redis.set(
        this.getKey(sessionId),
        JSON.stringify(state),
        'EX',
        this.ttlSeconds,
      );
    } catch (err: any) {
      this.logger.warn(
        `Lỗi ghi cache Redis session ${sessionId}: ${err.message}`,
      );
    }
  }

  async deleteState(sessionId: string): Promise<void> {
    try {
      await this.redis.del(this.getKey(sessionId));
    } catch {}
  }

  private getNextItemLockKey(sessionId: string): string {
    return `session:${sessionId}:next-item-lock`;
  }

  /**
   * Khóa ngắn hạn nguyên tử cho bước chọn câu tiếp theo (SRS 15.5, P1 audit 11/12/2026):
   * `SET key token PX ttl NX`. Trả token nếu giành được khóa, `null` nếu request khác
   * đang giữ khóa. Redis lỗi ⇒ dùng khóa trong tiến trình (vẫn chặn trùng trên 1 instance).
   */
  async acquireNextItemLock(
    sessionId: string,
    ttlMs: number,
  ): Promise<string | null> {
    const key = this.getNextItemLockKey(sessionId);
    const token = randomUUID();
    try {
      const ok = await this.redis.set(key, token, 'PX', ttlMs, 'NX');
      return ok === 'OK' ? token : null;
    } catch {
      if (this.localLocks.has(key)) return null;
      this.localLocks.set(key, token);
      setTimeout(() => {
        if (this.localLocks.get(key) === token) this.localLocks.delete(key);
      }, ttlMs).unref?.();
      return token;
    }
  }

  /** Nhả khóa chỉ khi còn đúng token của mình (compare-and-delete bằng Lua). */
  async releaseNextItemLock(sessionId: string, token: string): Promise<void> {
    const key = this.getNextItemLockKey(sessionId);
    if (this.localLocks.get(key) === token) {
      this.localLocks.delete(key);
      return;
    }
    try {
      await this.redis.eval(
        "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end",
        1,
        key,
        token,
      );
    } catch {}
  }
}
