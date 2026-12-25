/**
 * Chuẩn hóa tên file tải/xuất toàn hệ thống (tiếng Việt không dấu, phân tách rõ
 * file mẫu `mau-import-*` và file xuất dữ liệu kèm ngữ cảnh + mốc thời gian).
 */

/** Chuyển chuỗi tiếng Việt có dấu / ký tự đặc biệt thành slug an toàn cho tên file. */
export function slugifyFilenamePart(
  input: string,
  fallback = 'du-lieu',
  maxLength = 60,
): string {
  const normalized = input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLength)
    .replace(/-+$/g, '');
  return normalized || fallback;
}

/** Định dạng mốc thời gian `YYYYMMDD-HHmm` theo múi giờ Việt Nam (UTC+7). */
export function formatExportTimestamp(date: Date = new Date()): string {
  const vn = new Date(date.getTime() + 7 * 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${vn.getUTCFullYear()}${pad(vn.getUTCMonth() + 1)}${pad(vn.getUTCDate())}` +
    `-${pad(vn.getUTCHours())}${pad(vn.getUTCMinutes())}`
  );
}

/** Tạo giá trị header Content-Disposition an toàn hỗ trợ cả ASCII lẫn UTF-8. */
export function buildContentDisposition(filename: string): string {
  const safeAscii = filename.replace(/["\\\r\n]/g, '');
  return `attachment; filename="${safeAscii}"; filename*=UTF-8''${encodeURIComponent(safeAscii)}`;
}

const PARTICIPANT_STATUS_SLUG: Record<string, string> = {
  NOT_STARTED: 'chua-thi',
  IN_PROGRESS: 'dang-thi',
  COMPLETED: 'hoan-thanh',
  ABANDONED: 'bo-giua-chung',
};

export function participantStatusSlug(status?: string): string | null {
  if (!status) return null;
  return PARTICIPANT_STATUS_SLUG[status] ?? slugifyFilenamePart(status, 'loc');
}
