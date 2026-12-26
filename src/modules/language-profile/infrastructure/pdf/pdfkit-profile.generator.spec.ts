import * as fs from 'node:fs';
import * as path from 'node:path';
import PDFDocument from 'pdfkit';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProfilePdfData } from '../../domain/ports/profile-pdf-generator.port';
import { PdfKitProfileGenerator } from './pdfkit-profile.generator';

interface RecordedTextCall {
  text: string;
  x?: number;
  y?: number;
  page: number;
  options: Record<string, unknown>;
}

interface RecordedRectCall {
  x: number;
  y: number;
  width: number;
  height: number;
}

const pdfPrototype = (
  PDFDocument as unknown as {
    prototype: Record<string, (...args: any[]) => any>;
  }
).prototype;

function recordPdfCalls() {
  const textCalls: RecordedTextCall[] = [];
  const rectCalls: RecordedRectCall[] = [];
  const roundedRectCalls: RecordedRectCall[] = [];
  const originalText = pdfPrototype.text;
  const originalRect = pdfPrototype.rect;
  const originalRoundedRect = pdfPrototype.roundedRect;
  const addPageSpy = vi.spyOn(pdfPrototype, 'addPage');

  vi.spyOn(pdfPrototype, 'text').mockImplementation(function (
    this: unknown,
    text: string,
    xOrOptions?: number | Record<string, unknown>,
    y?: number,
    options?: Record<string, unknown>,
  ) {
    const page = addPageSpy.mock.calls.length;
    if (typeof xOrOptions === 'object' && xOrOptions !== null) {
      textCalls.push({
        text: String(text),
        page,
        options: xOrOptions,
      });
      return originalText.call(this, text, xOrOptions);
    }
    textCalls.push({
      text: String(text),
      x: xOrOptions,
      y,
      page,
      options: options ?? {},
    });
    return originalText.call(this, text, xOrOptions, y, options);
  });

  vi.spyOn(pdfPrototype, 'rect').mockImplementation(function (
    this: unknown,
    x: number,
    y: number,
    width: number,
    height: number,
    ...rest: any[]
  ) {
    rectCalls.push({ x, y, width, height });
    return originalRect.call(this, x, y, width, height, ...rest);
  });

  vi.spyOn(pdfPrototype, 'roundedRect').mockImplementation(function (
    this: unknown,
    x: number,
    y: number,
    width: number,
    height: number,
    ...rest: any[]
  ) {
    roundedRectCalls.push({ x, y, width, height });
    return originalRoundedRect.call(this, x, y, width, height, ...rest);
  });

  return { textCalls, rectCalls, roundedRectCalls, addPageSpy };
}

function countPdfPages(buffer: Buffer): number {
  const raw = buffer.toString('latin1');
  return (raw.match(/\/Type\s*\/Page\b/g) ?? []).length;
}

function buildIssue78Data(): ProfilePdfData {
  const historyDates = [
    '2026-12-11T08:30:00.000Z',
    '2026-12-11T09:15:00.000Z',
    '2026-12-10T08:00:00.000Z',
    '2026-12-09T08:45:00.000Z',
    '2026-12-08T09:30:00.000Z',
    '2026-12-07T10:00:00.000Z',
    '2026-12-06T10:30:00.000Z',
  ];
  const historyTitles = [
    '[UAT 12/12] DEF-026 vung bien duoi (sai het)',
    'Kỳ thi Nghiệm thu Metric 2026-12-11 (v2)',
    'Kỳ thi Đầu vào HK1 2026 - Đợt 1',
    'Kỳ thi Đầu vào HK1 2026 - Đợt 2',
    'Kỳ thi Chẩn đoán năng lực tiếng Anh',
    'Kỳ thi Thử nghiệm CAT-Rasch',
    'Kỳ thi Xếp lớp tiếng Anh cơ bản',
  ];

  return {
    generatedAt: new Date('2026-12-26T03:00:00.000Z'),
    student: {
      studentCode: '23110289',
      fullName: 'Nguyễn Văn Sinh Viên',
      email: '23110289@student.edu.vn',
    },
    latest: {
      completedAt: '2026-12-20T08:30:00.000Z',
      cefrLevel: 'B1',
      cefrConfidence: 'MEDIUM',
      theta: 0.42,
      standardError: 0.31,
      confidenceInterval95: [-0.19, 1.03],
      itemsAdministered: 18,
      stoppingReason: 'SE_THRESHOLD',
      skillProfiles: [
        {
          skill: 'VOCABULARY',
          itemsAnswered: 9,
          correctCount: 6,
          accuracy: 0.67,
        },
        {
          skill: 'GRAMMAR',
          itemsAnswered: 9,
          correctCount: 5,
          accuracy: 0.56,
        },
      ],
      errorPatterns: [
        {
          topic: 'academic_vocabulary',
          skill: 'VOCABULARY',
          errorCount: 2,
          totalCount: 3,
        },
        { topic: 'grammar_other_function', skill: 'GRAMMAR', errorRate: 0.5 },
        {
          topic: 'vocab_adjective',
          skill: 'VOCABULARY',
          errorCount: 1,
          totalCount: 2,
        },
        { topic: 'grammar_preposition', skill: 'GRAMMAR', errorRate: 0.4 },
        { topic: 'grammar_pronoun', skill: 'GRAMMAR', errorCount: 2 },
        {
          topic: 'vocab_noun',
          skill: 'VOCABULARY',
          errorCount: 1,
          totalCount: 3,
        },
      ],
      recommendations: [
        'Ưu tiên ôn tập và củng cố các chủ điểm còn sai sót: present_perfect, vocab_noun, grammar_conjunction.',
        'Luyện thêm các dạng bài về academic_vocabulary và grammar_preposition.',
      ],
    },
    history: historyTitles.map((title, index) => ({
      examRoundTitle: title,
      completedAt: new Date(historyDates[index]),
      itemsAdministered: 18 - index,
      cefrLevel: index < 2 ? 'B1' : index === 6 ? null : 'A2',
      theta: index === 6 ? null : 0.42 - index * 0.1,
      standardError: index === 6 ? null : 0.31 + index * 0.02,
      status: index === 6 ? 'ABANDONED' : 'COMPLETED',
    })),
  };
}

function buildEmptyProfileData(): ProfilePdfData {
  return {
    generatedAt: new Date('2026-12-26T03:00:00.000Z'),
    student: {
      studentCode: '23110000',
      fullName: 'Sinh Viên Chưa Thi',
      email: 'empty@student.edu.vn',
    },
    latest: null,
    history: [],
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('PdfKitProfileGenerator', () => {
  it('không còn ký tự theta Hy Lạp trong mã nguồn sinh PDF', () => {
    const source = fs.readFileSync(
      path.resolve(
        process.cwd(),
        'src/modules/language-profile/infrastructure/pdf/pdfkit-profile.generator.ts',
      ),
      'utf8',
    );
    expect(source).not.toContain('θ');
    expect(source).toContain('Rasch Theta');
  });

  it('tạo đúng số trang, nhãn chủ đề tiếng Việt và chân trang không sinh trang thừa cho kịch bản Issue #78', async () => {
    const { textCalls, addPageSpy } = recordPdfCalls();
    const generator = new PdfKitProfileGenerator();

    const buffer = await generator.generate(buildIssue78Data());

    expect(buffer.subarray(0, 5).toString('ascii')).toBe('%PDF-');

    const pageCount = countPdfPages(buffer);
    expect(pageCount).toBe(2);
    // Trang đầu được tạo trong constructor, các trang còn lại do nội dung ngắt
    expect(addPageSpy).toHaveBeenCalledTimes(pageCount);

    const allText = textCalls.map((call) => call.text).join('\n');
    expect(allText).not.toContain('θ');
    expect(allText).toContain('Rasch Theta');
    expect(allText).toContain('Rasch Theta ± SE');

    const expectedLabels = [
      'Từ vựng học thuật (Academic Vocabulary)',
      'Ngữ pháp — Từ chức năng khác',
      'Từ vựng — Tính từ (Adjective)',
      'Ngữ pháp — Giới từ (Preposition)',
      'Ngữ pháp — Đại từ (Pronoun)',
      'Từ vựng — Danh từ (Noun)',
      'Thì hiện tại hoàn thành (Present Perfect)',
      'Ngữ pháp — Liên từ (Conjunction)',
    ];
    for (const label of expectedLabels) {
      expect(allText).toContain(label);
    }

    const rawTokens = [
      'academic_vocabulary',
      'grammar_other_function',
      'vocab_adjective',
      'grammar_preposition',
      'grammar_pronoun',
      'vocab_noun',
      'present_perfect',
      'grammar_conjunction',
    ];
    for (const token of rawTokens) {
      expect(allText).not.toContain(token);
    }

    const footerCalls = textCalls.filter(
      (call) =>
        typeof call.y === 'number' &&
        call.y > 800 &&
        call.options.lineBreak === false,
    );
    expect(footerCalls).toHaveLength(pageCount * 2);
    expect(
      footerCalls.filter((call) => call.text.startsWith('Trang ')),
    ).toHaveLength(pageCount);
    for (const footer of footerCalls) {
      expect(footer.options.lineBreak).toBe(false);
    }
    expect(allText).toContain('Trang 1 / 2');
    expect(allText).toContain('Trang 2 / 2');
  });

  it('xử lý sinh viên chưa có hồ sơ năng lực và lịch sử rỗng trên một trang', async () => {
    const { textCalls, addPageSpy } = recordPdfCalls();
    const generator = new PdfKitProfileGenerator();

    const buffer = await generator.generate(buildEmptyProfileData());

    const pageCount = countPdfPages(buffer);
    expect(pageCount).toBe(1);
    expect(addPageSpy).toHaveBeenCalledTimes(1);

    const allText = textCalls.map((call) => call.text).join('\n');
    expect(allText).toContain(
      'Sinh viên chưa có hồ sơ năng lực (chưa hoàn thành phiên thi CAT nào).',
    );
    expect(allText).toContain('Chưa có lịch sử làm bài thi nào.');
    expect(allText).not.toContain('θ');

    const footerCalls = textCalls.filter(
      (call) => typeof call.y === 'number' && call.y > 800,
    );
    expect(footerCalls).toHaveLength(2);
    for (const footer of footerCalls) {
      expect(footer.options.lineBreak).toBe(false);
    }
  });

  it('cho phép tiêu đề kỳ thi dài xuống dòng đầy đủ và tăng chiều cao hàng', async () => {
    const { textCalls, rectCalls } = recordPdfCalls();
    const generator = new PdfKitProfileGenerator();
    const longTitle =
      'Kỳ thi Nghiệm thu Metric 2026-12-11 (v2) — Phiên bản kiểm thử chuyên sâu dành cho sinh viên năm nhất khối Công nghệ thông tin';
    const data = buildIssue78Data();
    data.history = [
      {
        examRoundTitle: longTitle,
        completedAt: new Date('2026-12-11T08:30:00.000Z'),
        itemsAdministered: 18,
        cefrLevel: 'B1',
        theta: 0.42,
        standardError: 0.31,
        status: 'COMPLETED',
      },
    ];

    const buffer = await generator.generate(data);
    expect(countPdfPages(buffer)).toBeGreaterThanOrEqual(1);

    const titleCall = textCalls.find((call) => call.text === longTitle);
    expect(titleCall).toBeDefined();
    expect(titleCall?.options.width).toBe(170);
    expect(titleCall?.options.ellipsis).toBeUndefined();
    expect(titleCall?.options.lineBreak).not.toBe(false);
    expect(rectCalls.some((call) => call.height > 24)).toBe(true);
  });

  it('lặp lại tiêu đề bảng và chân trang đúng số trang khi lịch sử kéo dài nhiều trang', async () => {
    const { textCalls, addPageSpy } = recordPdfCalls();
    const generator = new PdfKitProfileGenerator();
    const base = buildIssue78Data();
    base.history = Array.from({ length: 12 }, (_, index) => ({
      examRoundTitle: `Kỳ thi Nghiệm thu Metric 2026-12-${String(11 - index).padStart(2, '0')} (v${index + 1}) — Đánh giá năng lực tiếng Anh học thuật toàn diện`,
      completedAt: new Date(
        new Date('2026-12-28T08:00:00.000Z').getTime() - index * 86400000,
      ),
      itemsAdministered: 18,
      cefrLevel: 'B1',
      theta: 0.42,
      standardError: 0.31,
      status: 'COMPLETED',
    }));

    const buffer = await generator.generate(base);
    const pageCount = countPdfPages(buffer);
    expect(pageCount).toBeGreaterThanOrEqual(2);
    expect(addPageSpy).toHaveBeenCalledTimes(pageCount);

    const examHeaderCalls = textCalls.filter((call) => call.text === 'Kỳ thi');
    expect(examHeaderCalls.length).toBeGreaterThanOrEqual(2);
    const thetaHeaderCalls = textCalls.filter(
      (call) => call.text === 'Rasch Theta ± SE',
    );
    expect(thetaHeaderCalls.length).toBeGreaterThanOrEqual(2);

    const footerCalls = textCalls.filter(
      (call) =>
        typeof call.y === 'number' &&
        call.y > 800 &&
        call.options.lineBreak === false,
    );
    expect(footerCalls).toHaveLength(pageCount * 2);
  });

  it('không để tiêu đề bảng lịch sử mồ côi khi hàng đầu tiên cao đẩy sát cuối trang', async () => {
    const { textCalls } = recordPdfCalls();
    const generator = new PdfKitProfileGenerator();
    const data = buildIssue78Data();
    data.latest!.recommendations = [
      ...data.latest!.recommendations,
      'Bổ sung thêm bài tập về thì hiện tại hoàn thành và câu điều kiện để củng cố nền tảng ngữ pháp. '
        .repeat(3)
        .trim(),
    ];
    data.history[0] = {
      ...data.history[0],
      examRoundTitle:
        'Kỳ thi Nghiệm thu Metric 2026-12-11 (v2) — Phiên bản kiểm thử chuyên sâu dành cho sinh viên năm nhất khối Công nghệ thông tin và Truyền thông',
    };

    const buffer = await generator.generate(data);
    expect(countPdfPages(buffer)).toBeGreaterThanOrEqual(2);

    const dateCallPattern = /^\d{2}\/\d{2}\/\d{4}$/;
    const headingCall = textCalls.find(
      (call) => call.text === '4. LỊCH SỬ ĐÁNH GIÁ CAT',
    );
    const headerCalls = textCalls.filter((call) => call.text === 'Ngày thi');
    expect(headingCall).toBeDefined();
    expect(headerCalls.length).toBeGreaterThanOrEqual(1);
    expect(headerCalls[0].page).toBe(headingCall!.page);

    for (const header of headerCalls) {
      const headerIndex = textCalls.indexOf(header);
      const nextHeaderIndex = textCalls.findIndex(
        (call, idx) => idx > headerIndex && call.text === 'Ngày thi',
      );
      const nextRowIndex = textCalls.findIndex(
        (call, idx) => idx > headerIndex && dateCallPattern.test(call.text),
      );
      expect(nextRowIndex).toBeGreaterThan(headerIndex);
      if (nextHeaderIndex !== -1) {
        expect(nextRowIndex).toBeLessThan(nextHeaderIndex);
      }
      expect(textCalls[nextRowIndex].page).toBe(header.page);
    }
  });

  it('tự động tăng chiều cao thẻ kết quả với mô tả CEFR dài và itemsAdministered null', async () => {
    const { textCalls, roundedRectCalls } = recordPdfCalls();
    const generator = new PdfKitProfileGenerator();
    const data = buildIssue78Data();
    data.latest = {
      ...data.latest!,
      cefrLevel: 'C1_PLUS',
      itemsAdministered: null,
    };

    const buffer = await generator.generate(data);
    expect(countPdfPages(buffer)).toBeGreaterThanOrEqual(1);

    const allText = textCalls.map((call) => call.text).join('\n');
    expect(allText).toContain('Số câu hỏi: — câu');
    expect(allText).toContain(
      'Cao cấp (Advanced) — Sử dụng ngôn ngữ linh hoạt, chuẩn xác trong học thuật và chuyên môn.',
    );

    const card = roundedRectCalls.find(
      (call) => call.x === 42 && call.width > 500 && call.height > 108,
    );
    expect(card).toBeDefined();

    const descCall = textCalls.find((call) =>
      call.text.includes('Cao cấp (Advanced)'),
    );
    expect(descCall).toBeDefined();
    expect(descCall!.y ?? 0).toBeGreaterThanOrEqual(card!.y);
    expect((descCall!.y ?? 0) + 12).toBeLessThanOrEqual(card!.y + card!.height);
  });
});
