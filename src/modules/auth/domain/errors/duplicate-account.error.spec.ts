import { describe, it, expect } from 'vitest';
import { DuplicateAccountError } from './duplicate-account.error';

describe('DuplicateAccountError', () => {
  it('mang theo trường bị trùng và tên lỗi riêng', () => {
    const error = new DuplicateAccountError('studentCode');

    expect(error).toBeInstanceOf(Error);
    expect(error.field).toBe('studentCode');
    expect(error.name).toBe('DuplicateAccountError');
    expect(error.message).toBe('Duplicate account field: studentCode');
  });

  it('phân biệt được từng loại trường duy nhất', () => {
    expect(new DuplicateAccountError('email').field).toBe('email');
    expect(new DuplicateAccountError('teacherCode').field).toBe('teacherCode');
  });
});
