import {
  ConflictException,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { CEFRLevel, Prisma, Skill } from '@prisma/client';
import { PrismaService } from '../../../shared/prisma/prisma.service';
import { LiteLlmClient } from '../../llm-gateway/infrastructure/litellm-client';
import {
  resolveGatewayConfig,
  stripJsonFences,
} from '../../llm-gateway/infrastructure/openai-compatible-url';
import { checkGeneratedBatch } from '../domain/check-generated-batch';
import { contentFingerprint } from '../domain/content-fingerprint';
import { assertJobLease, type JobLease } from '../infrastructure/job-lease';
import { reserveAiCall } from '../infrastructure/ai-budget';
import { AiBatchSpecStore } from '../infrastructure/ai-batch-spec.store';

type Candidate = {
  content: string;
  options: Record<string, string>;
  correctAnswer: string;
  explanation: string;
  skill: Skill;
  cefrTarget: CEFRLevel;
  topicTag?: string | null;
  irtB: number;
};

type PreparedItem = {
  candidate: Candidate;
  skill: Skill;
  cefrTarget: CEFRLevel;
  averageIrtB: number;
  refIds: string[];
};

const DEFAULT_MULTI_SKILLS: Skill[] = [Skill.VOCABULARY, Skill.GRAMMAR];
const DEFAULT_MULTI_CEFR: CEFRLevel[] = [
  CEFRLevel.A1,
  CEFRLevel.A2,
  CEFRLevel.B1,
  CEFRLevel.B2,
];

export function resolveItemTopicTag(
  batchTopicTag: string | null,
  candidateTopicTag?: string | null,
): string | null {
  const fixed = batchTopicTag?.trim();
  if (fixed) return fixed;
  if (typeof candidateTopicTag === 'string') {
    const tagged = candidateTopicTag.trim();
    if (tagged) return tagged.slice(0, 50);
  }
  return null;
}

export function distributeQuota(
  total: number,
  skills: Skill[],
  cefrTargets: CEFRLevel[],
): Array<{ skill: Skill; cefrTarget: CEFRLevel; quota: number }> {
  const combos: Array<{ skill: Skill; cefrTarget: CEFRLevel }> = [];
  for (const skill of skills) {
    for (const cefrTarget of cefrTargets) {
      combos.push({ skill, cefrTarget });
    }
  }
  const active = combos.slice(0, total);
  const base = Math.floor(total / active.length);
  const remainder = total % active.length;
  return active.map((combo, index) => ({
    ...combo,
    quota: base + (index < remainder ? 1 : 0),
  }));
}

function normalizeCandidateLabels(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const record = raw as Record<string, unknown>;
  const skill =
    typeof record.skill === 'string'
      ? record.skill.trim().toUpperCase()
      : record.skill;
  const cefrTarget =
    typeof record.cefrTarget === 'string'
      ? record.cefrTarget
          .trim()
          .toUpperCase()
          .replace(/[\s-]+/g, '_')
          .replace(/\+$/, '_PLUS')
      : record.cefrTarget;
  return { ...record, skill, cefrTarget };
}

@Injectable()
export class ProcessAiBatchUseCase {
  private readonly logger = new Logger(ProcessAiBatchUseCase.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly specStore?: AiBatchSpecStore,
  ) {}

  async execute(batchId: string, lease: JobLease): Promise<void> {
    if (lease.batchId !== batchId) throw new Error('JOB_BATCH_MISMATCH');
    const batch = await this.prisma.itemBatch.findUnique({
      where: { id: batchId },
    });
    if (
      !batch ||
      batch.source !== 'AI_GENERATED' ||
      batch.status !== 'GENERATING' ||
      !batch.requestedCount
    )
      throw new ConflictException('Lô không ở trạng thái sinh câu');

    const storedSpec =
      !batch.skill || !batch.cefrTarget
        ? await this.specStore?.get(batchId)
        : null;
    const skills = batch.skill
      ? [batch.skill]
      : storedSpec?.skills?.length
        ? storedSpec.skills
        : DEFAULT_MULTI_SKILLS;
    const cefrTargets = batch.cefrTarget
      ? [batch.cefrTarget]
      : storedSpec?.cefrTargets?.length
        ? storedSpec.cefrTargets
        : DEFAULT_MULTI_CEFR;

    const gateway = resolveGatewayConfig(process.env);
    if (!gateway.baseUrl || !gateway.apiKey || !gateway.model)
      throw new Error('AI_NOT_CONFIGURED');
    const referenceLimit = Number(process.env.AI_REFERENCE_EXAMPLES ?? 5);
    if (
      !Number.isInteger(referenceLimit) ||
      referenceLimit < 3 ||
      referenceLimit > 5
    )
      throw new Error('AI_NOT_CONFIGURED');
    const chunkSize = Number(process.env.AI_GENERATION_CHUNK_SIZE ?? 10);
    if (!Number.isInteger(chunkSize) || chunkSize < 1 || chunkSize > 20)
      throw new Error('AI_NOT_CONFIGURED');
    const delayMs = Number(process.env.AI_GENERATION_DELAY_MS ?? 0);
    if (!Number.isInteger(delayMs) || delayMs < 0 || delayMs > 60000)
      throw new Error('AI_NOT_CONFIGURED');

    const client = new LiteLlmClient({
      baseUrl: gateway.baseUrl,
      apiKey: gateway.apiKey,
      model: gateway.model,
      timeoutMs: 90000,
      maxPromptChars: 20000,
      maxResponseBytes: 262144,
      maxOutputTokens: 8192,
    });

    const plan = distributeQuota(batch.requestedCount, skills, cefrTargets);
    const prepared: PreparedItem[] = [];
    let callsSent = 0;

    for (const slice of plan) {
      const samples = await this.prisma.item.findMany({
        where: {
          status: 'FINAL_APPROVED',
          skill: slice.skill,
          cefrTarget: slice.cefrTarget,
        },
        select: {
          id: true,
          content: true,
          options: true,
          correctAnswer: true,
          irtB: true,
        },
        take: referenceLimit,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      });
      if (samples.length < 3) throw new Error('INSUFFICIENT_REFERENCE_ITEMS');

      const examples = samples.map(({ id: _id, ...sample }) => sample);
      const topicInstruction = batch.topicTag
        ? `topic ${JSON.stringify(batch.topicTag)} (keep topicTag equal to ${JSON.stringify(batch.topicTag)})`
        : 'no fixed topic (assign a concise snake_case topicTag up to 50 chars per question, e.g. "past_simple" or "academic_vocab")';
      const average =
        samples.reduce((sum, sample) => sum + sample.irtB, 0) / samples.length;
      const refIds = samples.map((sample) => sample.id);

      let remaining = slice.quota;
      while (remaining > 0) {
        const batchQuota = Math.min(remaining, chunkSize);
        const prompt = `Generate ${batchQuota} original English multiple-choice questions for ${slice.skill}, CEFR ${slice.cefrTarget}, ${topicInstruction}. Use the following examples only as guidance; do not copy them. Each question must have exactly four distinct options A-D, exactly one correct answer and a clear explanation. Return only a JSON array of objects with content, options, correctAnswer, explanation, skill, cefrTarget, topicTag, and numeric irtB between -4 and 4. Examples: ${JSON.stringify(examples)}`;

        if (callsSent > 0 && delayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, delayMs));
        }
        await reserveAiCall(this.prisma, batchId, lease);
        callsSent++;
        const response = await client.generate(prompt);
        let parsed: unknown;
        try {
          parsed = JSON.parse(stripJsonFences(response.content));
        } catch {
          throw new Error('AI_OUTPUT_INVALID');
        }
        if (
          !Array.isArray(parsed) ||
          parsed.length < 1 ||
          parsed.length > batchQuota * 2
        )
          throw new Error('AI_OUTPUT_INVALID');
        const normalizedParsed = parsed.map(normalizeCandidateLabels);
        const validation = checkGeneratedBatch(
          normalizedParsed,
          slice.skill,
          slice.cefrTarget,
        );
        const accepted = normalizedParsed
          .filter((_, index) => validation[index]?.errors.length === 0)
          .slice(0, batchQuota) as Candidate[];
        const rejectedReasons = validation
          .filter((v) => v.errors.length > 0)
          .flatMap((v) => v.errors);
        if (accepted.length < batchQuota) {
          this.logger.warn(
            `Lô ${batchId} (${slice.skill}/${slice.cefrTarget}): đạt ${accepted.length}/${batchQuota} câu hợp lệ (loại: ${rejectedReasons.join(', ') || 'AI trả thiếu'})`,
          );
        }
        for (const candidate of accepted) {
          prepared.push({
            candidate,
            skill: slice.skill,
            cefrTarget: slice.cefrTarget,
            averageIrtB: average,
            refIds,
          });
        }
        remaining -= batchQuota;
      }
    }

    await this.prisma.$transaction(async (tx) => {
      await assertJobLease(tx, lease);
      const updated = await tx.itemBatch.updateMany({
        where: { id: batchId, status: 'GENERATING' },
        data: { status: prepared.length ? 'CHECKING' : 'FAILED' },
      });
      if (updated.count !== 1)
        throw new ConflictException('Trạng thái lô đã thay đổi');
      for (const entry of prepared)
        await tx.item.create({
          data: {
            batchId,
            content: entry.candidate.content.trim(),
            options: entry.candidate.options as Prisma.InputJsonObject,
            correctAnswer: entry.candidate.correctAnswer,
            explanation: {
              create: { content: entry.candidate.explanation.trim() },
            },
            skill: entry.skill,
            cefrTarget: entry.cefrTarget,
            topicTag: resolveItemTopicTag(
              batch.topicTag,
              entry.candidate.topicTag,
            ),
            irtB: entry.averageIrtB,
            contentHash: contentFingerprint(entry.candidate),
            status: 'DRAFT',
            generatedFromRefIds: entry.refIds,
          },
        });
      if (prepared.length)
        await tx.itemBatchJob.create({ data: { batchId, kind: 'CHECK' } });
    });
  }
}
