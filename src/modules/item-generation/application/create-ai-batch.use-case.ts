import {
  BadRequestException,
  ConflictException,
  Injectable,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { CEFRLevel, Prisma, Skill } from '@prisma/client';
import { isUUID } from 'class-validator';
import { PrismaService } from '../../../shared/prisma/prisma.service';
import { resolveGatewayConfig } from '../../llm-gateway/infrastructure/openai-compatible-url';
import { ConfigService } from '@nestjs/config';
import { AiBatchSpecStore } from '../infrastructure/ai-batch-spec.store';

type Input = {
  name?: string;
  skill?: Skill;
  skills?: Skill[];
  cefrTarget?: CEFRLevel;
  cefrTargets?: CEFRLevel[];
  topicTag?: string;
  count: number;
  operationId: string;
};

function normalizeSelection<T extends string>(
  single: T | undefined,
  multiple: T[] | undefined,
  allowed: readonly string[],
): T[] | null {
  const raw = Array.isArray(multiple)
    ? multiple
    : single !== undefined
      ? [single]
      : [];
  if (raw.length === 0) return null;
  const deduped: T[] = [];
  for (const val of raw) {
    if (typeof val !== 'string' || !allowed.includes(val)) return null;
    if (!deduped.includes(val)) deduped.push(val);
  }
  return deduped;
}

@Injectable()
export class CreateAiBatchUseCase {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    @Optional() private readonly specStore?: AiBatchSpecStore,
  ) {}

  async execute(actorId: string, input: Input) {
    const skills = input
      ? normalizeSelection(input.skill, input.skills, Object.values(Skill))
      : null;
    const cefrTargets = input
      ? normalizeSelection(
          input.cefrTarget,
          input.cefrTargets,
          Object.values(CEFRLevel),
        )
      : null;
    if (
      !input ||
      !isUUID(input.operationId) ||
      !skills ||
      !cefrTargets ||
      !Number.isInteger(input.count) ||
      input.count < 1 ||
      input.count > this.config.getOrThrow<number>('AI_GENERATION_MAX_ITEMS') ||
      (input.name !== undefined &&
        (typeof input.name !== 'string' || input.name.length > 100)) ||
      (input.topicTag !== undefined &&
        (typeof input.topicTag !== 'string' || input.topicTag.length > 50))
    )
      throw new BadRequestException(
        'Thông tin lô hoặc mã thao tác không hợp lệ',
      );
    const storedSkill = skills.length === 1 ? skills[0] : null;
    const storedCefr = cefrTargets.length === 1 ? cefrTargets[0] : null;
    const existing = await this.findExisting(
      actorId,
      input,
      storedSkill,
      storedCefr,
    );
    if (existing) return existing;
    const gateway = resolveGatewayConfig({
      LITELLM_BASE_URL: this.config.get<string>('LITELLM_BASE_URL'),
      LITELLM_MODEL: this.config.get<string>('LITELLM_MODEL'),
      LITELLM_API_KEY: this.config.get<string>('LITELLM_API_KEY'),
      GEMINI_API_KEY: this.config.get<string>('GEMINI_API_KEY'),
      GEMINI_MODEL: this.config.get<string>('GEMINI_MODEL'),
    });
    if (!gateway.baseUrl || !gateway.apiKey || !gateway.model)
      throw new ServiceUnavailableException(
        'Chưa cấu hình dịch vụ AI cho tạo câu hỏi',
      );
    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const batch = await tx.itemBatch.create({
          data: {
            source: 'AI_GENERATED',
            createdById: actorId,
            name: input.name?.trim() || null,
            skill: storedSkill,
            cefrTarget: storedCefr,
            topicTag: input.topicTag?.trim() || null,
            requestedCount: input.count,
            status: 'GENERATING',
          },
        });
        await tx.itemBatchJob.create({
          data: { id: input.operationId, batchId: batch.id, kind: 'GENERATE' },
        });
        return { batchId: batch.id, status: batch.status };
      });
      if ((skills.length > 1 || cefrTargets.length > 1) && this.specStore) {
        await this.specStore.save(created.batchId, { skills, cefrTargets });
      }
      return created;
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const prior = await this.findExisting(
          actorId,
          input,
          storedSkill,
          storedCefr,
        );
        if (prior) return prior;
      }
      throw error;
    }
  }

  private async findExisting(
    actorId: string,
    input: Input,
    storedSkill: Skill | null,
    storedCefr: CEFRLevel | null,
  ) {
    const job = await this.prisma.itemBatchJob.findUnique({
      where: { id: input.operationId },
      include: { batch: true },
    });
    if (!job) return null;
    const batch = job.batch;
    if (
      job.kind !== 'GENERATE' ||
      batch.createdById !== actorId ||
      batch.source !== 'AI_GENERATED' ||
      batch.name !== (input.name?.trim() || null) ||
      batch.skill !== storedSkill ||
      batch.cefrTarget !== storedCefr ||
      batch.topicTag !== (input.topicTag?.trim() || null) ||
      batch.requestedCount !== input.count
    )
      throw new ConflictException('Mã thao tác đã được dùng cho yêu cầu khác');
    return { batchId: batch.id, status: batch.status };
  }
}
