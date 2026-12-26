import { describe, expect, it } from 'vitest';
import {
  TOPIC_LABELS,
  formatRecommendationTopics,
  formatTopicLabel,
} from './topic-label.util';

const FRONTEND_TOPIC_TAGS = [
  'academic_vocabulary',
  'sustainable_vocab',
  'phrasal_verbs',
  'collocations',
  'idioms',
  'word_formation',
  'word_forms',
  'to_be_present',
  'present_simple',
  'past_simple',
  'present_perfect',
  'comparative',
  'comparatives',
  'modal_verbs',
  'passive_voice',
  'conditionals',
  'first_conditional',
  'second_conditional',
  'third_conditional',
  'mixed_conditionals',
  'relative_clauses',
  'participle_clauses',
  'inversion',
  'subjunctive_mood',
  'cleft_sentences',
  'prepositions',
  'transport_prepositions',
  'Past Tenses & Conditionals',
];

const CLOTH_TOPIC_TAGS = [
  'vocab_noun',
  'vocab_verb',
  'vocab_adjective',
  'vocab_adverb',
  'vocab_other',
  'vocab_unknown',
  'grammar_article',
  'grammar_preposition',
  'grammar_pronoun',
  'grammar_wh_relative',
  'grammar_conjunction',
  'grammar_quantifier',
  'grammar_be_have_do',
  'grammar_modal',
  'grammar_comparison',
  'grammar_verb_form',
  'grammar_word_form',
  'grammar_other_function',
];

describe('TOPIC_LABELS', () => {
  it('chứa đầy đủ 46 mã chủ đề frontend và CLOTH', () => {
    const expectedTags = [...FRONTEND_TOPIC_TAGS, ...CLOTH_TOPIC_TAGS];
    expect(expectedTags).toHaveLength(46);
    expect(Object.keys(TOPIC_LABELS).sort()).toEqual(expectedTags.sort());
    for (const tag of expectedTags) {
      expect(TOPIC_LABELS[tag]).toBeTruthy();
    }
  });

  it('ánh xạ đúng nhãn tiếng Việt cho các mã chủ đề tiêu biểu', () => {
    expect(TOPIC_LABELS.academic_vocabulary).toBe(
      'Từ vựng học thuật (Academic Vocabulary)',
    );
    expect(TOPIC_LABELS.present_perfect).toBe(
      'Thì hiện tại hoàn thành (Present Perfect)',
    );
    expect(TOPIC_LABELS['Past Tenses & Conditionals']).toBe(
      'Past Tenses & Conditionals',
    );
    expect(TOPIC_LABELS.vocab_noun).toBe('Từ vựng — Danh từ (Noun)');
    expect(TOPIC_LABELS.vocab_adjective).toBe('Từ vựng — Tính từ (Adjective)');
    expect(TOPIC_LABELS.grammar_preposition).toBe(
      'Ngữ pháp — Giới từ (Preposition)',
    );
    expect(TOPIC_LABELS.grammar_pronoun).toBe('Ngữ pháp — Đại từ (Pronoun)');
    expect(TOPIC_LABELS.grammar_conjunction).toBe(
      'Ngữ pháp — Liên từ (Conjunction)',
    );
    expect(TOPIC_LABELS.grammar_other_function).toBe(
      'Ngữ pháp — Từ chức năng khác',
    );
  });

  it('dịch toàn bộ mã tiếng Anh sang nhãn khác với mã gốc', () => {
    for (const tag of [...FRONTEND_TOPIC_TAGS, ...CLOTH_TOPIC_TAGS]) {
      if (tag === 'Past Tenses & Conditionals') continue;
      expect(TOPIC_LABELS[tag]).not.toBe(tag);
    }
  });
});

describe('formatTopicLabel', () => {
  it('trả về chuỗi rỗng với đầu vào rỗng hoặc null/undefined', () => {
    expect(formatTopicLabel()).toBe('');
    expect(formatTopicLabel(null)).toBe('');
    expect(formatTopicLabel(undefined)).toBe('');
    expect(formatTopicLabel('')).toBe('');
    expect(formatTopicLabel('   ')).toBe('');
  });

  it('chuẩn hóa khoảng trắng và tra cứu không phân biệt hoa thường', () => {
    expect(formatTopicLabel('  academic_vocabulary  ')).toBe(
      'Từ vựng học thuật (Academic Vocabulary)',
    );
    expect(formatTopicLabel('PRESENT_PERFECT')).toBe(
      'Thì hiện tại hoàn thành (Present Perfect)',
    );
    expect(formatTopicLabel('Vocab_Noun')).toBe('Từ vựng — Danh từ (Noun)');
    expect(formatTopicLabel('Past Tenses & Conditionals')).toBe(
      'Past Tenses & Conditionals',
    );
  });

  it('chuyển mã snake_case/kebab-case chưa ánh xạ sang Title Case', () => {
    expect(formatTopicLabel('custom_topic_tag')).toBe('Custom Topic Tag');
    expect(formatTopicLabel('custom-topic-tag')).toBe('Custom Topic Tag');
    expect(formatTopicLabel('new__topic--tag')).toBe('New Topic Tag');
    expect(formatTopicLabel('CUSTOM_TOPIC_TAG')).toBe('Custom Topic Tag');
  });

  it('không trả về hàm prototype cho các khóa kế thừa Object.prototype', () => {
    for (const key of ['toString', 'constructor', '__proto__']) {
      const label = formatTopicLabel(key);
      expect(typeof label).toBe('string');
      expect(label.length).toBeGreaterThan(0);
    }
    expect(formatTopicLabel('toString')).toBe('toString');
    expect(formatTopicLabel('constructor')).toBe('constructor');
    expect(formatTopicLabel('__proto__')).toBe('Proto');
  });

  it('giữ nguyên nhãn tiếng Việt có khoảng trắng hoặc không có mã hóa', () => {
    expect(formatTopicLabel('Mệnh đề quan hệ')).toBe('Mệnh đề quan hệ');
    expect(formatTopicLabel('Từ vựng - Ngữ pháp')).toBe('Từ vựng - Ngữ pháp');
    expect(formatTopicLabel('Từ vựng học thuật')).toBe('Từ vựng học thuật');
  });
});

describe('formatRecommendationTopics', () => {
  it('thay thế các mã snake_case nhúng bằng nhãn tiếng Việt', () => {
    const input =
      'Ưu tiên ôn tập và củng cố các chủ điểm còn sai sót: present_perfect, vocab_noun, grammar_conjunction.';
    expect(formatRecommendationTopics(input)).toBe(
      'Ưu tiên ôn tập và củng cố các chủ điểm còn sai sót: Thì hiện tại hoàn thành (Present Perfect), Từ vựng — Danh từ (Noun), Ngữ pháp — Liên từ (Conjunction).',
    );
  });

  it('thay thế nhiều mã, kể cả viết hoa và mã chưa ánh xạ', () => {
    expect(
      formatRecommendationTopics(
        'Ôn ACADEMIC_VOCABULARY; luyện grammar_other_function và custom_topic_tag.',
      ),
    ).toBe(
      'Ôn Từ vựng học thuật (Academic Vocabulary); luyện Ngữ pháp — Từ chức năng khác và Custom Topic Tag.',
    );
  });

  it('không làm hỏng URL hoặc email có chứa dấu gạch dưới', () => {
    const input =
      'Xem https://example.com/ho_so_nang_luc hoặc gửi về nguyen_van_a@example.com trước hạn.';
    expect(formatRecommendationTopics(input)).toBe(input);
  });

  it('không làm hỏng văn bản không chứa mã snake_case', () => {
    expect(formatRecommendationTopics('')).toBe('');
    expect(
      formatRecommendationTopics(
        'Ôn tập câu điều kiện loại 2 và 3, chú ý thì hiện tại hoàn thành.',
      ),
    ).toBe('Ôn tập câu điều kiện loại 2 và 3, chú ý thì hiện tại hoàn thành.');
  });

  it('không làm hỏng từ chỉ chứa một phần khớp mã snake_case', () => {
    expect(formatRecommendationTopics('Mã 123abc_def giữ nguyên')).toBe(
      'Mã 123abc_def giữ nguyên',
    );
    expect(formatRecommendationTopics('_foo_bar và foo_bar_ giữ nguyên')).toBe(
      '_foo_bar và foo_bar_ giữ nguyên',
    );
  });

  it('thay thế mã nằm trong ngoặc, đầu/cuối chuỗi hoặc kèm dấu câu', () => {
    expect(
      formatRecommendationTopics(
        '(vocab_noun) vocab_noun. present_perfect: ok',
      ),
    ).toBe(
      '(Từ vựng — Danh từ (Noun)) Từ vựng — Danh từ (Noun). Thì hiện tại hoàn thành (Present Perfect): ok',
    );
    expect(formatRecommendationTopics('present_perfect')).toBe(
      'Thì hiện tại hoàn thành (Present Perfect)',
    );
  });

  it('xử lý tuyến tính nhanh trên đầu vào đối kháng', () => {
    const adversarialInputs = [
      'a'.repeat(20000),
      '.'.repeat(20000) + 'x',
      'a_b.'.repeat(3000),
      'a_b,'.repeat(3000),
    ];

    for (const input of adversarialInputs) {
      const startedAt = performance.now();
      const result = formatRecommendationTopics(input);
      const elapsedMs = performance.now() - startedAt;
      expect(typeof result).toBe('string');
      expect(elapsedMs).toBeLessThan(200);
    }
  });
});
