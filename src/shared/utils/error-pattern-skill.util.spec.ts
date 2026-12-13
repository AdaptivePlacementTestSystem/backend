import { describe, it, expect } from 'vitest';
import { resolveErrorPatternSkill } from './error-pattern-skill.util';

describe('resolveErrorPatternSkill', () => {
  it('giữ nguyên skill hợp lệ, chuẩn hoá hoa/thường', () => {
    expect(resolveErrorPatternSkill('past_simple', 'GRAMMAR')).toBe('GRAMMAR');
    expect(resolveErrorPatternSkill('past_simple', 'vocabulary')).toBe(
      'VOCABULARY',
    );
    expect(resolveErrorPatternSkill('sustainable_vocab', 'GRAMMAR')).toBe(
      'GRAMMAR',
    );
  });

  it('suy luận VOCABULARY từ topicTag khi record cũ thiếu skill', () => {
    expect(resolveErrorPatternSkill('sustainable_vocab')).toBe('VOCABULARY');
    expect(resolveErrorPatternSkill('collocation')).toBe('VOCABULARY');
    expect(resolveErrorPatternSkill('phrasal_verbs')).toBe('VOCABULARY');
  });

  it('mặc định GRAMMAR khi thiếu skill và topic không thuộc từ vựng', () => {
    expect(resolveErrorPatternSkill('past_simple')).toBe('GRAMMAR');
    expect(resolveErrorPatternSkill(undefined, null)).toBe('GRAMMAR');
    expect(resolveErrorPatternSkill(null, '')).toBe('GRAMMAR');
  });
});
