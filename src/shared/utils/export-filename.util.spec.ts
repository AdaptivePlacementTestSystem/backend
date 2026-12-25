import { describe, it, expect } from 'vitest';
import {
  buildContentDisposition,
  formatExportTimestamp,
  participantStatusSlug,
  slugifyFilenamePart,
} from './export-filename.util';

describe('export-filename.util', () => {
  it('chuyển tiếng Việt có dấu và chữ đ/Đ thành slug an toàn', () => {
    expect(slugifyFilenamePart('Kỳ thi Đánh giá Đầu vào HK1 2026!')).toBe(
      'ky-thi-danh-gia-dau-vao-hk1-2026',
    );
    expect(slugifyFilenamePart('   ', 'mac-dinh')).toBe('mac-dinh');
  });

  it('định dạng timestamp YYYYMMDD-HHmm theo UTC+7', () => {
    const utc = new Date('2026-12-25T11:30:00.000Z');
    expect(formatExportTimestamp(utc)).toBe('20261225-1830');
  });

  it('tạo Content-Disposition có cả filename và filename*', () => {
    expect(buildContentDisposition('mau-import-tai-khoan-sinh-vien.xlsx')).toBe(
      'attachment; filename="mau-import-tai-khoan-sinh-vien.xlsx"; filename*=UTF-8\'\'mau-import-tai-khoan-sinh-vien.xlsx',
    );
  });

  it('ánh xạ trạng thái thí sinh sang slug tiếng Việt không dấu', () => {
    expect(participantStatusSlug('COMPLETED')).toBe('hoan-thanh');
    expect(participantStatusSlug('NOT_STARTED')).toBe('chua-thi');
    expect(participantStatusSlug(undefined)).toBeNull();
  });
});
