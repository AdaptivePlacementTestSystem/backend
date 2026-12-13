/**
 * Nhãn hiển thị CEFR dùng chung cho EduZ (SRS VII) và CSV báo cáo.
 *
 * Giá trị lưu DB là enum `PRE_A1`, `A1`, `A2`, `B1`, `B2`, `C1_PLUS`; payload
 * công bố cho EduZ và nhãn CSV cần `Pre-A1`, `C1+`. Tập trung tại một hàm để
 * không mỗi màn hình format một kiểu (TC2.1).
 */
const CEFR_DISPLAY_LABELS: Readonly<Record<string, string>> = {
  PRE_A1: 'Pre-A1',
  C1_PLUS: 'C1+',
};

export function formatCefrLabel(level: string): string {
  if (!level) return '';
  return CEFR_DISPLAY_LABELS[level] ?? level;
}
