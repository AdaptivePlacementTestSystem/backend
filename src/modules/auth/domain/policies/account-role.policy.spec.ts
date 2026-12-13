import { describe, expect, it } from 'vitest';
import {
  InvalidAccountRoleError,
  assertAccountRole,
} from './account-role.policy';

describe('assertAccountRole (D-04)', () => {
  it.each(['STUDENT', 'TEACHER', 'ADMIN'])('cho phép %s', (role) => {
    expect(() => assertAccountRole(role)).not.toThrow();
  });
  it('chặn EDUZ_SERVICE và role lạ', () => {
    expect(() => assertAccountRole('EDUZ_SERVICE')).toThrow(
      InvalidAccountRoleError,
    );
    expect(() => assertAccountRole('X')).toThrow(InvalidAccountRoleError);
  });
});
