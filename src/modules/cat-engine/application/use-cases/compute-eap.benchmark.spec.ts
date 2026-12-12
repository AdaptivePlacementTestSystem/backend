import { ConfigService } from '@nestjs/config';
import { describe, expect, it } from 'vitest';
import { configuration } from '../../../../config/configuration';
import { ComputeEapUseCase, ItemResponseInput } from './compute-eap.use-case';

/**
 * R-02b: benchmark EAP computation against the real configured use case.
 * A deterministic Mulberry32 stream keeps the 1,000 synthetic cases identical
 * on every run, so the latency budget is the only moving part.
 */
const SEED = 20261211;
const CASES = 1_000;
const RESPONSES_PER_CASE = 25;
const WARMUP_CALLS = 20;

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function percentile(sorted: number[], ratio: number): number {
  const index = Math.max(0, Math.ceil(sorted.length * ratio) - 1);
  return sorted[index];
}

function buildCases(): ItemResponseInput[][] {
  const rng = mulberry32(SEED);
  return Array.from({ length: CASES }, () =>
    Array.from({ length: RESPONSES_PER_CASE }, () => ({
      irtB: -4 + rng() * 8,
      isCorrect: rng() < 0.5,
    })),
  );
}

describe('ComputeEapUseCase benchmark (R-02b)', () => {
  it('keeps 1,000 x 25-response EAP calls well under the 50 ms budget', () => {
    const config = new ConfigService(configuration());
    const useCase = new ComputeEapUseCase(config);
    const cases = buildCases();

    for (let i = 0; i < WARMUP_CALLS; i++) {
      useCase.execute(cases[i % cases.length]);
    }

    const latencies: number[] = [];
    for (const responses of cases) {
      const startedAt = performance.now();
      const estimate = useCase.execute(responses);
      latencies.push(performance.now() - startedAt);

      expect(Number.isFinite(estimate.theta)).toBe(true);
      expect(estimate.theta).toBeGreaterThanOrEqual(-4);
      expect(estimate.theta).toBeLessThanOrEqual(4);
      expect(estimate.standardError).toBeGreaterThanOrEqual(0.1);
    }

    const sorted = [...latencies].sort((a, b) => a - b);
    const avg = latencies.reduce((sum, value) => sum + value, 0) / CASES;
    const p50 = percentile(sorted, 0.5);
    const p95 = percentile(sorted, 0.95);
    const max = sorted[sorted.length - 1];

    console.log(
      `[EAP benchmark] n=${CASES} responses=${RESPONSES_PER_CASE} avg=${avg.toFixed(3)}ms p50=${p50.toFixed(3)}ms p95=${p95.toFixed(3)}ms max=${max.toFixed(3)}ms`,
    );

    expect(avg).toBeLessThan(50);
    expect(p95).toBeLessThan(50);
  }, 30_000);
});
