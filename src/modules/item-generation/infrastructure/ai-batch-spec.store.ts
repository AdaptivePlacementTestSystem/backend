import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CEFRLevel, Skill } from '@prisma/client';
import Redis from 'ioredis';

export interface AiBatchSpec {
  skills: Skill[];
  cefrTargets: CEFRLevel[];
}

const SPEC_TTL_SECONDS = 7 * 24 * 60 * 60;

/**
 * Lưu danh sách đa kỹ năng / đa mức CEFR của lô AI (BUG-08 Phương án A) mà không cần đổi schema DB.
 * Dùng Redis làm lớp lưu bền vững giữa API và worker, có fallback bộ nhớ cục bộ trong môi trường test.
 */
@Injectable()
export class AiBatchSpecStore implements OnModuleDestroy {
  private readonly logger = new Logger(AiBatchSpecStore.name);
  private readonly fallback = new Map<string, AiBatchSpec>();
  private client?: Redis;

  constructor(private readonly config: ConfigService) {
    const host = this.config.get<string>('REDIS_HOST');
    if (host && process.env.NODE_ENV !== 'test') {
      this.client = new Redis({
        host,
        port: Number(this.config.get<number>('REDIS_PORT') ?? 6379),
        password: this.config.get<string>('REDIS_PASSWORD') || undefined,
        lazyConnect: true,
        maxRetriesPerRequest: 2,
      });
      this.client.on('error', () => {
        // Fallback bộ nhớ sẽ xử lý khi Redis tạm thời không sẵn sàng
      });
    }
  }

  private key(batchId: string): string {
    return `item-batch:gen-spec:${batchId}`;
  }

  async save(batchId: string, spec: AiBatchSpec): Promise<void> {
    this.fallback.set(batchId, spec);
    if (!this.client) return;
    try {
      await this.client.set(
        this.key(batchId),
        JSON.stringify(spec),
        'EX',
        SPEC_TTL_SECONDS,
      );
    } catch {
      this.logger.warn(`Không ghi được spec đa lựa chọn cho lô ${batchId}`);
    }
  }

  async get(batchId: string): Promise<AiBatchSpec | null> {
    if (this.client) {
      try {
        const raw = await this.client.get(this.key(batchId));
        if (raw) return JSON.parse(raw) as AiBatchSpec;
      } catch {
        this.logger.warn(`Không đọc được spec đa lựa chọn cho lô ${batchId}`);
      }
    }
    return this.fallback.get(batchId) ?? null;
  }

  async onModuleDestroy(): Promise<void> {
    if (this.client) {
      await this.client.quit().catch(() => undefined);
    }
  }
}
