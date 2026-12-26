/**
 * Nhãn tiếng Việt cho các mã chủ đề (topicTag) dùng trong hồ sơ năng lực.
 * Đồng bộ với danh sách nhãn chủ đề của frontend và bổ sung các mã CLOTH.
 */
export const TOPIC_LABELS: Record<string, string> = {
  // Từ vựng (Vocabulary)
  academic_vocabulary: 'Từ vựng học thuật (Academic Vocabulary)',
  sustainable_vocab: 'Từ vựng chủ đề môi trường (Sustainable Vocab)',
  phrasal_verbs: 'Cụm động từ (Phrasal Verbs)',
  collocations: 'Cụm từ cố định (Collocations)',
  idioms: 'Thành ngữ (Idioms)',
  word_formation: 'Cấu tạo từ (Word Formation)',
  word_forms: 'Từ loại / Cấu tạo từ (Word Forms)',

  // Ngữ pháp (Grammar)
  to_be_present: 'Động từ To Be ở hiện tại',
  present_simple: 'Thì hiện tại đơn (Present Simple)',
  past_simple: 'Thì quá khứ đơn (Past Simple)',
  present_perfect: 'Thì hiện tại hoàn thành (Present Perfect)',
  comparative: 'Câu so sánh (Comparatives)',
  comparatives: 'Câu so sánh (Comparatives)',
  modal_verbs: 'Động từ khuyết thiếu (Modal Verbs)',
  passive_voice: 'Câu bị động (Passive Voice)',
  conditionals: 'Câu điều kiện (Conditionals)',
  first_conditional: 'Câu điều kiện loại 1 (First Conditional)',
  second_conditional: 'Câu điều kiện loại 2 (Second Conditional)',
  third_conditional: 'Câu điều kiện loại 3 (Third Conditional)',
  mixed_conditionals: 'Câu điều kiện hỗn hợp (Mixed Conditionals)',
  relative_clauses: 'Mệnh đề quan hệ (Relative Clauses)',
  participle_clauses: 'Mệnh đề phân từ (Participle Clauses)',
  inversion: 'Đảo ngữ (Inversion)',
  subjunctive_mood: 'Thể giả định (Subjunctive Mood)',
  cleft_sentences: 'Câu chẻ (Cleft Sentences)',
  prepositions: 'Giới từ (Prepositions)',
  transport_prepositions: 'Giới từ chỉ phương tiện (Transport Prepositions)',
  'Past Tenses & Conditionals': 'Past Tenses & Conditionals',

  // Nhóm từ vựng CLOTH (CLOTH Vocabulary)
  vocab_noun: 'Từ vựng — Danh từ (Noun)',
  vocab_verb: 'Từ vựng — Động từ (Verb)',
  vocab_adjective: 'Từ vựng — Tính từ (Adjective)',
  vocab_adverb: 'Từ vựng — Trạng từ (Adverb)',
  vocab_other: 'Từ vựng — Loại từ khác',
  vocab_unknown: 'Từ vựng — Chưa phân loại',

  // Nhóm ngữ pháp CLOTH (CLOTH Grammar)
  grammar_article: 'Ngữ pháp — Mạo từ (Article)',
  grammar_preposition: 'Ngữ pháp — Giới từ (Preposition)',
  grammar_pronoun: 'Ngữ pháp — Đại từ (Pronoun)',
  grammar_wh_relative: 'Ngữ pháp — Từ nghi vấn & Mệnh đề quan hệ',
  grammar_conjunction: 'Ngữ pháp — Liên từ (Conjunction)',
  grammar_quantifier: 'Ngữ pháp — Lượng từ (Quantifier)',
  grammar_be_have_do: 'Ngữ pháp — Trợ động từ (Be / Have / Do)',
  grammar_modal: 'Ngữ pháp — Động từ khuyết thiếu (Modal)',
  grammar_comparison: 'Ngữ pháp — Câu so sánh (Comparison)',
  grammar_verb_form: 'Ngữ pháp — Dạng động từ (Verb Form)',
  grammar_word_form: 'Ngữ pháp — Từ loại (Word Form)',
  grammar_other_function: 'Ngữ pháp — Từ chức năng khác',
};

const TOPIC_TAG_PATTERN = /\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/gi;
const PROTOCOL_PREFIX_PATTERN = /^(?:https?:|www\.)/i;
const DOMAIN_PART_PATTERN = /^[a-z0-9_-]+$/i;
const LEADING_PUNCTUATION = new Set(['(', '"', "'", '«', '[']);
const TRAILING_PUNCTUATION = new Set([
  '.',
  ',',
  ';',
  ':',
  '!',
  '?',
  ')',
  ']',
  '}',
  "'",
  '"',
  '»',
]);

function lookupTopicLabel(key: string): string | undefined {
  return Object.prototype.hasOwnProperty.call(TOPIC_LABELS, key)
    ? TOPIC_LABELS[key]
    : undefined;
}

/** Loại bỏ dấu câu bao quanh một token theo thời gian tuyến tính O(n). */
function stripTokenPunctuation(raw: string): string {
  let start = 0;
  let end = raw.length;
  while (start < end && LEADING_PUNCTUATION.has(raw[start])) {
    start += 1;
  }
  while (end > start && TRAILING_PUNCTUATION.has(raw[end - 1])) {
    end -= 1;
  }
  return raw.slice(start, end);
}

/** Kiểm tra token đã bỏ dấu câu có phải URL/email/tên miền hay không theo thời gian tuyến tính O(n). */
function isUrlOrEmailToken(token: string): boolean {
  if (!token) return false;
  if (token.includes('@') || token.includes('/') || token.includes('\\')) {
    return true;
  }
  if (PROTOCOL_PREFIX_PATTERN.test(token)) return true;
  if (!token.includes('.')) return false;
  const parts = token.split('.');
  return (
    parts.length >= 2 && parts.every((part) => DOMAIN_PART_PATTERN.test(part))
  );
}

/** Định dạng mã chủ đề (topicTag) sang nhãn tiếng Việt dễ hiểu, có fallback Title Case. */
export function formatTopicLabel(tag?: string | null): string {
  if (!tag) return '';
  const trimmed = tag.trim();
  if (!trimmed) return '';

  const mapped =
    lookupTopicLabel(trimmed) ?? lookupTopicLabel(trimmed.toLowerCase());
  if (mapped) return mapped;

  if (!/[_-]/.test(trimmed) || /\s/.test(trimmed)) {
    return trimmed;
  }

  return trimmed
    .split(/[_-]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ');
}

/** Thay thế các mã chủ đề dạng snake_case nhúng trong nội dung khuyến nghị bằng nhãn tiếng Việt. */
export function formatRecommendationTopics(text: string): string {
  if (!text) return '';
  return text.replace(/\S+/g, (rawToken) => {
    const stripped = stripTokenPunctuation(rawToken);
    if (isUrlOrEmailToken(stripped)) {
      return rawToken;
    }
    return rawToken.replace(TOPIC_TAG_PATTERN, (match: string) =>
      formatTopicLabel(match),
    );
  });
}
