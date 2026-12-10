import { describe, it, expect } from 'vitest';
import { formatCefrLabel } from './cefr-label.util';

describe('formatCefrLabel', () => {
  it.each([
    ['PRE_A1', 'Pre-A1'],
    ['A1', 'A1'],
    ['A2', 'A2'],
    ['B1', 'B1'],
    ['B2', 'B2'],
    ['C1_PLUS', 'C1+'],
  ])('chuyển %s thành nhãn hiển thị %s', (level, expected) => {
    expect(formatCefrLabel(level)).toBe(expected);
  });

  it('giữ nguyên giá trị lạ thay vì ném lỗi', () => {
    expect(formatCefrLabel('C2')).toBe('C2');
    expect(formatCefrLabel('')).toBe('');
  });
});
