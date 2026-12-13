/**
 * Chuẩn hoá `skill` của một error pattern.
 *
 * Các bản ghi LanguageProfile cũ có thể thiếu `skill`. Trước đây nơi đọc dữ liệu
 * fallback cứng về 'GRAMMAR', khiến các chủ điểm từ vựng (ví dụ
 * `sustainable_vocab`) bị báo sai kỹ năng. Hàm này:
 *   1. Giữ nguyên `skill` nếu đã có (chuẩn hoá hoa/thường cho 2 giá trị hợp lệ).
 *   2. Nếu thiếu, suy luận từ `topicTag` theo bộ từ khoá từ vựng.
 *   3. Mặc định về 'GRAMMAR' khi không nhận diện được.
 */

const SKILLS = ['GRAMMAR', 'VOCABULARY'] as const;

// Từ khoá nhận diện chủ điểm thuộc kỹ năng Từ vựng.
const VOCABULARY_TOPIC_PATTERN =
  /vocab|lexic|collocat|idiom|synonym|antonym|phrasal|word.?form|word.?choice|sustainab/;

export function resolveErrorPatternSkill(
  topicTag: unknown,
  skill?: unknown,
): string {
  const normalizedSkill =
    typeof skill === 'string' ? skill.trim().toUpperCase() : '';
  if (normalizedSkill && SKILLS.includes(normalizedSkill as never)) {
    return normalizedSkill;
  }
  if (normalizedSkill) return normalizedSkill;

  const tag = typeof topicTag === 'string' ? topicTag.toLowerCase() : '';
  return VOCABULARY_TOPIC_PATTERN.test(tag) ? 'VOCABULARY' : 'GRAMMAR';
}
