import { describe, expect, it } from 'vitest';
import {
  SessionStatus,
  StoppingReason,
  TestSessionEntity,
} from './test-session.entity';
import { SessionResponseEntity } from './session-response.entity';
import { Skill } from '../../../item-bank/domain/enums/skill.enum';

describe('TestSessionEntity & SessionResponseEntity', () => {
  it('khởi tạo giá trị mặc định và chuyển trạng thái complete()', () => {
    const session = new TestSessionEntity('sess-1', 'stu-1', 'round-1');
    expect(session.status).toBe(SessionStatus.IN_PROGRESS);
    expect(session.isCompleted()).toBe(false);
    expect(session.responses).toEqual([]);

    session.complete(0.45, 0.38, StoppingReason.SE_THRESHOLD);
    expect(session.isCompleted()).toBe(true);
    expect(session.status).toBe(SessionStatus.COMPLETED);
    expect(session.thetaFinal).toBe(0.45);
    expect(session.seFinal).toBe(0.38);
    expect(session.stoppingReason).toBe(StoppingReason.SE_THRESHOLD);
    expect(session.completedAt).toBeInstanceOf(Date);
  });

  it('SessionResponseEntity lưu skill tùy chọn với mặc định null', () => {
    const rDefault = new SessionResponseEntity(
      'r-1',
      'sess-1',
      'item-1',
      'A',
      true,
      0.1,
      0.8,
    );
    expect(rDefault.responseTimeMs).toBeNull();
    expect(rDefault.irtB).toBe(0);
    expect(rDefault.skill).toBeNull();

    const rWithSkill = new SessionResponseEntity(
      'r-2',
      'sess-1',
      'item-2',
      'B',
      false,
      -0.2,
      0.7,
      1500,
      new Date(),
      0.3,
      Skill.VOCABULARY,
    );
    expect(rWithSkill.skill).toBe(Skill.VOCABULARY);
    expect(rWithSkill.irtB).toBe(0.3);
  });
});
