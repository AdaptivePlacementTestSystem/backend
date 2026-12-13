import {
  Injectable,
  NotFoundException,
  Inject,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaTestSessionRepository } from '../../infrastructure/persistence/prisma-test-session.repository';
import { RedisSessionCacheService } from '../../infrastructure/cache/redis-session-cache.service';
import { SessionCleanupService } from '../services/session-cleanup.service';
import type { IItemRepository } from '../../../item-bank/domain/repositories/item.repository.interface';
import { ItemEntity } from '../../../item-bank/domain/entities/item.entity';
import {
  SessionStatus,
  StoppingReason,
} from '../../domain/entities/test-session.entity';

@Injectable()
export class ResumeSessionUseCase {
  constructor(
    private readonly sessionRepository: PrismaTestSessionRepository,
    private readonly cacheService: RedisSessionCacheService,
    private readonly sessionCleanupService: SessionCleanupService,
    @Inject('IItemRepository')
    private readonly itemRepository: IItemRepository,
    @Optional() private readonly configService?: ConfigService,
  ) {}

  async execute(sessionId: string): Promise<{
    examRoundId?: string;
    currentItem: ItemEntity | null;
    state: any;
    isExpired?: boolean;
  }> {
    const session = await this.sessionRepository.findById(sessionId);
    if (!session) {
      throw new NotFoundException('Không tìm thấy phiên làm bài');
    }

    // Quy tắc K5 / DC-20: Hết hạn phiên -> Lazy Cleanup qua SessionCleanupService
    const cleanupResult =
      await this.sessionCleanupService.cleanupIfExpired(session);
    if (cleanupResult.isExpired) {
      return {
        currentItem: null,
        state: {
          state: cleanupResult.status,
          stoppingReason:
            cleanupResult.stoppingReason ?? StoppingReason.TIMEOUT,
        },
        isExpired: true,
      };
    }

    if (session.status !== SessionStatus.IN_PROGRESS) {
      return {
        currentItem: null,
        state: {
          state: session.status,
          stoppingReason: session.stoppingReason,
        },
        isExpired: true,
      };
    }

    let cacheState = await this.cacheService.getState(sessionId);

    if (!cacheState) {
      const responses = session.responses;
      const lastResponse =
        responses.length > 0 ? responses[responses.length - 1] : null;
      const thetaInit =
        this.configService?.get<number>('cat.thetaInit') ?? -0.5;
      const priorVariance =
        this.configService?.get<number>('cat.priorVariance') ?? 1.0;
      const priorSD = Math.sqrt(priorVariance);

      let lastSkillPicked = lastResponse?.skill ?? null;
      if (!lastSkillPicked && lastResponse) {
        const lastItem = await this.itemRepository.findById(
          lastResponse.itemId,
        );
        lastSkillPicked = (lastItem?.skill as any) ?? null;
      }

      cacheState = {
        state: 'READY_FOR_NEXT',
        currentItemId: null,
        theta: lastResponse ? lastResponse.thetaAfter : thetaInit,
        se: lastResponse ? lastResponse.seAfter : priorSD,
        lastSkillPicked,
        itemsAdministered: responses.map((r) => r.itemId),
        lastUpdated: new Date().toISOString(),
      };
      await this.cacheService.setState(sessionId, cacheState);
    }

    let currentItem: ItemEntity | null = null;
    if (cacheState.currentItemId) {
      currentItem = await this.itemRepository.findById(
        cacheState.currentItemId,
      );
    }

    return {
      examRoundId: session.examRoundId,
      currentItem,
      state: cacheState,
    };
  }
}
