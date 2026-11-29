import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CreateAiBatchUseCase } from './create-ai-batch.use-case';
import { ConfigService } from '@nestjs/config';

afterEach(() => vi.unstubAllEnvs());
describe('queue AI generation', () => {
  const input = {
    skill: 'GRAMMAR' as const,
    cefrTarget: 'A2' as const,
    count: 2,
    operationId: randomUUID(),
  };
  function setup(existing: unknown = null) {
    const tx = {
      itemBatch: {
        create: vi
          .fn()
          .mockResolvedValue({ id: 'batch', status: 'GENERATING' }),
      },
      itemBatchJob: { create: vi.fn() },
    };
    const db = {
      itemBatchJob: { findUnique: vi.fn().mockResolvedValue(existing) },
      $transaction: vi.fn((fn) => fn(tx)),
    };
    return {
      db,
      tx,
      service: new CreateAiBatchUseCase(
        db as never,
        new ConfigService({ AI_GENERATION_MAX_ITEMS: 20 }),
      ),
    };
  }
  it('requires provider configuration before creating a job', async () => {
    vi.stubEnv('LITELLM_BASE_URL', '');
    vi.stubEnv('LITELLM_MODEL', '');
    vi.stubEnv('LITELLM_API_KEY', '');
    vi.stubEnv('GEMINI_API_KEY', '');
    const { db, service } = setup();
    await expect(service.execute('admin', input)).rejects.toThrow();
    expect(db.$transaction).not.toHaveBeenCalled();
  });
  it('falls back to Gemini OpenAI-compatible gateway when only GEMINI_API_KEY is configured (BUG-09)', async () => {
    vi.stubEnv('LITELLM_BASE_URL', '');
    vi.stubEnv('LITELLM_MODEL', '');
    vi.stubEnv('LITELLM_API_KEY', '');
    vi.stubEnv('GEMINI_API_KEY', 'test-gemini-key');
    vi.stubEnv('GEMINI_MODEL', 'gemini-2.0-flash');
    const { service } = setup();
    await expect(service.execute('admin', input)).resolves.toEqual({
      batchId: 'batch',
      status: 'GENERATING',
    });
  });
  it('supports multi-select skills and CEFR targets without schema migration (BUG-08)', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'test-gemini-key');
    vi.stubEnv('GEMINI_MODEL', 'gemini-2.0-flash');
    const specStore = { save: vi.fn().mockResolvedValue(undefined) };
    const { tx, db } = setup();
    const service = new CreateAiBatchUseCase(
      db as never,
      new ConfigService({ AI_GENERATION_MAX_ITEMS: 20 }),
      specStore as never,
    );
    await expect(
      service.execute('admin', {
        skills: ['GRAMMAR', 'VOCABULARY'],
        cefrTargets: ['A2', 'B1'],
        count: 6,
        operationId: randomUUID(),
      }),
    ).resolves.toEqual({ batchId: 'batch', status: 'GENERATING' });
    expect(tx.itemBatch.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          skill: null,
          cefrTarget: null,
          requestedCount: 6,
        }),
      }),
    );
    expect(specStore.save).toHaveBeenCalledWith('batch', {
      skills: ['GRAMMAR', 'VOCABULARY'],
      cefrTargets: ['A2', 'B1'],
    });
  });
  it('creates batch and job atomically', async () => {
    vi.stubEnv('LITELLM_BASE_URL', 'https://gateway.example');
    vi.stubEnv('LITELLM_API_KEY', 'fake');
    vi.stubEnv('LITELLM_MODEL', 'fake');
    const { tx, service } = setup();
    await expect(service.execute('admin', input)).resolves.toEqual({
      batchId: 'batch',
      status: 'GENERATING',
    });
    expect(tx.itemBatchJob.create).toHaveBeenCalledWith({
      data: { id: input.operationId, batchId: 'batch', kind: 'GENERATE' },
    });
  });
  it('returns an existing job only for the same actor and parameters', async () => {
    const batch = {
      id: 'batch',
      status: 'GENERATING',
      createdById: 'admin',
      source: 'AI_GENERATED',
      name: null,
      skill: input.skill,
      cefrTarget: input.cefrTarget,
      topicTag: null,
      requestedCount: input.count,
    };
    const { service, db } = setup({ kind: 'GENERATE', batch });
    await expect(service.execute('admin', input)).resolves.toEqual({
      batchId: 'batch',
      status: 'GENERATING',
    });
    await expect(service.execute('other', input)).rejects.toThrow();
    expect(db.$transaction).not.toHaveBeenCalled();
  });
});
