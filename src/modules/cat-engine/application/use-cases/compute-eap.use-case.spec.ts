import { describe, expect, it } from 'vitest';
import { ComputeEapUseCase } from './compute-eap.use-case';

function make(overrides: Record<string, number> = {}) {
  return new ComputeEapUseCase({
    get: (key: string) => overrides[key],
  } as never);
}
const mk = (b: number, ok: boolean) => ({ irtB: b, isCorrect: ok });

describe('ComputeEapUseCase (lưới 41 điểm khóa cứng, D-05)', () => {
  it('lưới luôn 41 điểm [-4,+4] bước 0,2 dù config đòi giá trị khác', () => {
    const uc = make({ 'cat.quadraturePoints': 61 });
    const grid = (uc as unknown as { quadraturePoints: number[] })
      .quadraturePoints;
    expect(grid).toHaveLength(41);
    expect(grid[0]).toBe(-4);
    expect(grid[40]).toBe(4);
    expect(grid[1] - grid[0]).toBeCloseTo(0.2, 6);
  });

  it('kết quả không phụ thuộc cat.quadraturePoints', () => {
    const r = [mk(0, true), mk(1, false), mk(-1, true)];
    expect(make({ 'cat.quadraturePoints': 11 }).execute(r)).toEqual(
      make().execute(r),
    );
  });

  it('toàn đúng: θ dương, trong [-4,4]', () => {
    const res = make().execute(Array.from({ length: 10 }, () => mk(0, true)));
    expect(res.theta).toBeGreaterThan(0.5);
    expect(res.theta).toBeLessThanOrEqual(4);
  });

  it('toàn sai: θ âm, trong [-4,4]', () => {
    const res = make().execute(Array.from({ length: 10 }, () => mk(0, false)));
    expect(res.theta).toBeLessThan(-0.5);
    expect(res.theta).toBeGreaterThanOrEqual(-4);
  });

  it('xen kẽ đúng/sai quanh b=0: θ gần 0 và SE giảm theo số câu', () => {
    const alt = (n: number) =>
      Array.from({ length: n }, (_, i) => mk(0, i % 2 === 0));
    const r4 = make().execute(alt(4));
    const r20 = make().execute(alt(20));
    expect(Math.abs(r20.theta)).toBeLessThan(0.3);
    expect(r20.standardError).toBeLessThan(r4.standardError);
  });

  it('chưa có câu trả lời: trả θ khởi tạo và SE = 1', () => {
    const res = make({ 'cat.thetaInit': -0.5 }).execute([]);
    expect(res.theta).toBe(-0.5);
    expect(res.standardError).toBe(1);
  });
});
