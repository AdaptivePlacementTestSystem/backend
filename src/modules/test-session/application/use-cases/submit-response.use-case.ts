import {
  Injectable,
  BadRequestException,
  ConflictException,
  NotFoundException,
  Inject,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ErrorCode, ItemStatus } from '@apt/shared-types';
import {
  SessionStatus,
  StoppingReason,
} from '../../domain/entities/test-session.entity';
import { PrismaTestSessionRepository } from '../../infrastructure/persistence/prisma-test-session.repository';
import { RedisSessionCacheService } from '../../infrastructure/cache/redis-session-cache.service';
import { CatEngineService } from '../../../cat-engine/application/services/cat-engine.service';
import type { IItemRepository } from '../../../item-bank/domain/repositories/item.repository.interface';
import { SessionResponseEntity } from '../../domain/entities/session-response.entity';
import { ComputeResultUseCase } from './compute-result.use-case';
import { SessionCleanupService } from '../services/session-cleanup.service';
import { randomUUID } from 'crypto';

import {
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
} from 'class-validator';

export class SubmitResponseDto {
  @IsString()
  @IsNotEmpty()
  sessionId: string;

  @IsString()
  @IsNotEmpty()
  itemId: string;

  @IsString()
  @IsIn(['A', 'B', 'C', 'D'], { message: 'Đáp án phải là A, B, C hoặc D' })
  response: 'A' | 'B' | 'C' | 'D';

  @IsNumber()
  @IsOptional()
  responseTimeMs?: number;
}

export interface SubmitResponseResult {
  isCorrect: boolean;
  thetaAfter: number;
  seAfter: number;
  shouldStop: boolean;
  stoppingReason?: string;
  sessionStatus: SessionStatus;
}

@Injectable()
export class SubmitResponseUseCase {
  constructor(
    private readonly sessionRepository: PrismaTestSessionRepository,
    private readonly cacheService: RedisSessionCacheService,
    private readonly catEngineService: CatEngineService,
    @Inject('IItemRepository')
    private readonly itemRepository: IItemRepository,
    private readonly computeResultUseCase: ComputeResultUseCase,
    @Optional() private readonly configService?: ConfigService,
    @Optional() private readonly sessionCleanupService?: SessionCleanupService,
  ) {}

  async execute(dto: SubmitResponseDto): Promise<SubmitResponseResult> {
    const session = await this.sessionRepository.findById(dto.sessionId);
    if (!session || session.status !== SessionStatus.IN_PROGRESS) {
      throw new BadRequestException('Phiên thi không tồn tại hoặc đã kết thúc');
    }

    if (this.sessionCleanupService) {
      const cleanup =
        await this.sessionCleanupService.cleanupIfExpired(session);
      if (cleanup.isExpired) {
        throw new ConflictException({
          code: ErrorCode.SESSION_EXPIRED,
          message: 'Bài thi đã hết thời gian làm bài.',
          details: { sessionStatus: cleanup.status },
        });
      }
    }

    let cacheState = await this.cacheService.getState(dto.sessionId);
    if (cacheState) {
      if (cacheState.state !== 'WAITING_FOR_ANSWER') {
        throw new BadRequestException(
          'Phiên thi đang chờ lấy câu hỏi tiếp theo, không thể nộp đáp án lúc này',
        );
      }
      if (cacheState.currentItemId !== dto.itemId) {
        throw new BadRequestException({
          code: ErrorCode.SESSION_ITEM_MISMATCH,
          message: 'Câu hỏi nộp không khớp với câu hỏi hiện tại',
        });
      }
    }

    if (session.responses.some((r) => r.itemId === dto.itemId)) {
      throw new BadRequestException('Câu hỏi này đã được nộp trong phiên thi');
    }

    const item = await this.itemRepository.findById(dto.itemId);
    if (!item) {
      throw new NotFoundException('Không tìm thấy câu hỏi tương ứng');
    }

    if (item.status !== ItemStatus.FINAL_APPROVED) {
      throw new BadRequestException('Câu hỏi không hợp lệ cho phiên thi');
    }

    const isCorrect =
      item.correctAnswer.toUpperCase() === dto.response.toUpperCase();

    const previousResponses = session.responses.map((r) => ({
      irtB: r.irtB,
      isCorrect: r.isCorrect,
    }));

    const allHistory = [...previousResponses, { irtB: item.irtB, isCorrect }];

    const estimate = this.catEngineService.computeEAP(allHistory);

    // session.responses đã được sắp xếp answeredAt ASC bởi PrismaTestSessionRepository.findById
    // -> seHistory = [SE_0, ..., SE_{k-1}, SE_k] với SE_k là SE hiện tại (SRS Mục 4.5, DC-46)
    const seHistory = [
      ...session.responses.map((r) => r.seAfter),
      estimate.standardError,
    ];

    const stoppingCheck = this.catEngineService.checkStoppingCriterion({
      itemCount: allHistory.length,
      standardError: estimate.standardError,
      currentTheta: estimate.theta,
      expiresAt: session.expiresAt,
      seHistory,
    });

    const responseEntity = new SessionResponseEntity(
      randomUUID(),
      dto.sessionId,
      dto.itemId,
      dto.response,
      isCorrect,
      estimate.theta,
      estimate.standardError,
      dto.responseTimeMs ?? null,
      new Date(),
      item.irtB,
    );
    await this.sessionRepository.recordResponse(responseEntity);

    const existingAdministered =
      cacheState?.itemsAdministered ?? session.responses.map((r) => r.itemId);
    const updatedAdministered = existingAdministered.includes(dto.itemId)
      ? existingAdministered
      : [...existingAdministered, dto.itemId];

    const readyForNextState = {
      state: 'READY_FOR_NEXT' as const,
      currentItemId: null,
      theta: estimate.theta,
      se: estimate.standardError,
      lastSkillPicked: item.skill,
      itemsAdministered: updatedAdministered,
      lastUpdated: new Date().toISOString(),
    };

    let sessionStatus = SessionStatus.IN_PROGRESS;
    if (stoppingCheck.shouldStop && stoppingCheck.reason) {
      const minItems =
        this.configService?.get<number>('cat.boundaryMinItems') ?? 8;
      try {
        if (
          stoppingCheck.reason === StoppingReason.TIMEOUT &&
          allHistory.length < minItems
        ) {
          await this.sessionRepository.abandon(
            dto.sessionId,
            StoppingReason.TIMEOUT,
          );
          await this.cacheService.deleteState(dto.sessionId);
          sessionStatus = SessionStatus.ABANDONED;
        } else {
          await this.computeResultUseCase.execute(
            dto.sessionId,
            estimate.theta,
            estimate.standardError,
            stoppingCheck.reason as any,
          );
          await this.cacheService.deleteState(dto.sessionId);
          sessionStatus = SessionStatus.COMPLETED;
        }
      } catch (error) {
        await this.cacheService.setState(dto.sessionId, readyForNextState);
        throw error;
      }
    } else {
      await this.cacheService.setState(dto.sessionId, readyForNextState);
    }

    return {
      isCorrect,
      thetaAfter: estimate.theta,
      seAfter: estimate.standardError,
      shouldStop: stoppingCheck.shouldStop,
      stoppingReason: stoppingCheck.reason,
      sessionStatus,
    };
  }
}
