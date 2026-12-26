import { describe, expect, it, vi } from 'vitest';
import { TestSessionController } from './test-session.controller';

describe('resume response', () => {
  it('does not disclose the answer or IRT parameters of the current item', async () => {
    const resume = {
      execute: vi.fn().mockResolvedValue({
        currentItem: {
          id: 'i',
          content: 'Question',
          options: { A: 'one' },
          skill: 'GRAMMAR',
          cefrTarget: 'A1',
          correctAnswer: 'A',
          irtB: 1,
        },
        state: { state: 'WAITING_FOR_ANSWER' },
      }),
    };
    const repository = {
      findById: vi.fn().mockResolvedValue({ studentId: 's' }),
    };
    const controller = new TestSessionController(
      {} as any,
      {} as any,
      resume as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      repository as any,
      {} as any,
      {} as any,
      {} as any,
    );
    const result = await controller.resumeSession('session', {
      sub: 's',
      role: 'STUDENT',
    } as any);
    expect(result.currentItem).toEqual({
      id: 'i',
      content: 'Question',
      options: { A: 'one' },
      skill: 'GRAMMAR',
      cefrTarget: 'A1',
    });
    expect(result.currentItem).not.toHaveProperty('correctAnswer');
    expect(result.currentItem).not.toHaveProperty('irtB');
  });

  it('sanitizes state to omit theta, se, lastSkillPicked, and raw itemsAdministered (S-C1)', async () => {
    const resume = {
      execute: vi.fn().mockResolvedValue({
        examRoundId: 'round-1',
        currentItem: null,
        state: {
          state: 'READY_FOR_NEXT',
          currentItemId: null,
          theta: 1.25,
          se: 0.42,
          lastSkillPicked: 'VOCABULARY',
          itemsAdministered: ['i1', 'i2', 'i3'],
          lastUpdated: '2026-12-01T00:00:00.000Z',
        },
      }),
    };
    const repository = {
      findById: vi.fn().mockResolvedValue({ studentId: 's' }),
    };
    const controller = new TestSessionController(
      {} as any,
      {} as any,
      resume as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      repository as any,
      {} as any,
      {} as any,
      {} as any,
    );
    const result = await controller.resumeSession('session', {
      sub: 's',
      role: 'STUDENT',
    } as any);
    expect(result.state).toEqual({
      state: 'READY_FOR_NEXT',
      currentItemId: null,
      itemCount: 3,
      lastUpdated: '2026-12-01T00:00:00.000Z',
    });
    expect(result.state).not.toHaveProperty('theta');
    expect(result.state).not.toHaveProperty('se');
    expect(result.state).not.toHaveProperty('lastSkillPicked');
    expect(result.state).not.toHaveProperty('itemsAdministered');
  });
});
