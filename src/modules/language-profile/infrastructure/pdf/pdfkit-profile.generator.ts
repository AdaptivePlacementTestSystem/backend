import { Injectable } from '@nestjs/common';
import * as fs from 'node:fs';
import * as path from 'node:path';
import PDFDocument from 'pdfkit';
import { formatCefrLabel } from '../../../../shared/utils/cefr-label.util';
import {
  formatRecommendationTopics,
  formatTopicLabel,
} from '../../../../shared/utils/topic-label.util';
import {
  IProfilePdfGenerator,
  ProfilePdfData,
} from '../../domain/ports/profile-pdf-generator.port';

const COLORS = {
  navy: '#00174b',
  primary: '#003ea8',
  accent: '#2563eb',
  lightBg: '#eff4ff',
  softBg: '#f8f9ff',
  border: '#dbe1ff',
  text: '#0b1c30',
  muted: '#434655',
  subtle: '#737686',
  teal: '#0f766e',
  amberBg: '#fef3c7',
  amberText: '#92400e',
  white: '#ffffff',
};

const SKILL_LABELS: Record<string, string> = {
  VOCABULARY: 'Từ vựng (Vocabulary)',
  GRAMMAR: 'Ngữ pháp (Grammar)',
};

const STATUS_LABELS: Record<string, string> = {
  COMPLETED: 'Hoàn thành',
  IN_PROGRESS: 'Đang làm',
  ABANDONED: 'Bỏ dở',
  EXPIRED: 'Hết giờ',
};

const CONFIDENCE_LABELS: Record<string, string> = {
  HIGH: 'Độ tin cậy cao',
  MEDIUM: 'Độ tin cậy trung bình',
  LOW: 'Độ tin cậy thấp (tham khảo)',
};

const CEFR_DESCRIPTIONS: Record<string, string> = {
  PRE_A1: 'Mới bắt đầu — Cần củng cố từ vựng và cấu trúc ngữ pháp nền tảng.',
  A1: 'Sơ cấp (Beginner) — Hiểu và sử dụng được các mẫu câu giao tiếp cơ bản.',
  A2: 'Tiền trung cấp (Elementary) — Giao tiếp được trong các tình huống quen thuộc hằng ngày.',
  B1: 'Trung cấp (Intermediate) — Xử lý tốt các tình huống học thuật và giao tiếp phổ biến.',
  B2: 'Trung cao cấp (Upper-Intermediate) — Sử dụng tiếng Anh tự tin, mạch lạc trong học thuật.',
  C1_PLUS:
    'Cao cấp (Advanced) — Sử dụng ngôn ngữ linh hoạt, chuẩn xác trong học thuật và chuyên môn.',
};

function formatDateVi(value: Date | string | null | undefined): string {
  if (!value) return '—';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  const vn = new Date(d.getTime() + 7 * 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(vn.getUTCDate())}/${pad(vn.getUTCMonth() + 1)}/${vn.getUTCFullYear()}`;
}

function formatDateTimeVi(value: Date | string | null | undefined): string {
  if (!value) return '—';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  const vn = new Date(d.getTime() + 7 * 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(vn.getUTCHours())}:${pad(vn.getUTCMinutes())} - ${pad(vn.getUTCDate())}/${pad(vn.getUTCMonth() + 1)}/${vn.getUTCFullYear()}`;
}

function resolveFontsDir(): string | null {
  const candidates = [
    path.resolve(__dirname, '../../../../assets/fonts'),
    path.resolve(process.cwd(), 'src/assets/fonts'),
    path.resolve(process.cwd(), 'dist/assets/fonts'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'BeVietnamPro-Regular.ttf'))) {
      return dir;
    }
  }
  return null;
}

@Injectable()
export class PdfKitProfileGenerator implements IProfilePdfGenerator {
  async generate(data: ProfilePdfData): Promise<Buffer> {
    return new Promise<Buffer>((resolve, reject) => {
      const doc = new PDFDocument({
        size: 'A4',
        margins: { top: 42, bottom: 48, left: 42, right: 42 },
        info: {
          Title: `Phiếu Hồ sơ Năng lực Tiếng Anh - ${data.student.studentCode}`,
          Author: 'Adaptive Placement Test System (CAT-Rasch)',
          Subject: 'Báo cáo kết quả đánh giá năng lực tiếng Anh thích ứng',
        },
        bufferPages: true,
      });

      const chunks: Buffer[] = [];
      doc.on('data', (chunk: Buffer) => chunks.push(chunk));
      doc.on('error', reject);
      doc.on('end', () => resolve(Buffer.concat(chunks)));

      const fontsDir = resolveFontsDir();
      const fontRegular = fontsDir ? 'BeVietnamPro' : 'Helvetica';
      const fontMedium = fontsDir ? 'BeVietnamPro-Medium' : 'Helvetica';
      const fontBold = fontsDir ? 'BeVietnamPro-Bold' : 'Helvetica-Bold';
      const fontItalic = fontsDir ? 'BeVietnamPro-Italic' : 'Helvetica-Oblique';

      if (fontsDir) {
        doc.registerFont(
          'BeVietnamPro',
          path.join(fontsDir, 'BeVietnamPro-Regular.ttf'),
        );
        doc.registerFont(
          'BeVietnamPro-Medium',
          path.join(fontsDir, 'BeVietnamPro-Medium.ttf'),
        );
        doc.registerFont(
          'BeVietnamPro-Bold',
          path.join(fontsDir, 'BeVietnamPro-Bold.ttf'),
        );
        doc.registerFont(
          'BeVietnamPro-Italic',
          path.join(fontsDir, 'BeVietnamPro-Italic.ttf'),
        );
      }

      const pageWidth = doc.page.width;
      const contentWidth = pageWidth - 84;
      const left = 42;

      const ensureSpace = (neededHeight: number) => {
        if (doc.y + neededHeight > doc.page.height - 62) {
          doc.addPage();
        }
      };

      // ===== 1. HEADER BANNER =====
      doc
        .save()
        .roundedRect(left, 36, contentWidth, 86, 10)
        .fill(COLORS.primary)
        .restore();

      doc
        .font(fontMedium)
        .fontSize(9)
        .fillColor('#dbe1ff')
        .text('ADAPTIVE PLACEMENT TEST SYSTEM (CAT-RASCH 1PL)', left + 20, 50);

      doc
        .font(fontBold)
        .fontSize(17)
        .fillColor(COLORS.white)
        .text('PHIẾU HỒ SƠ NĂNG LỰC TIẾNG ANH', left + 20, 66);

      doc
        .font(fontRegular)
        .fontSize(9.5)
        .fillColor('#e0e7ff')
        .text(
          `Ngày xuất phiếu: ${formatDateTimeVi(data.generatedAt)}`,
          left + 20,
          92,
        );

      // ===== 2. THÔNG TIN SINH VIÊN =====
      let y = 136;
      doc
        .save()
        .roundedRect(left, y, contentWidth, 68, 8)
        .fillAndStroke(COLORS.softBg, COLORS.border)
        .restore();

      doc
        .font(fontBold)
        .fontSize(10)
        .fillColor(COLORS.primary)
        .text('THÔNG TIN SINH VIÊN', left + 16, y + 10);

      const col2X = left + contentWidth * 0.54;
      doc
        .font(fontRegular)
        .fontSize(9.5)
        .fillColor(COLORS.muted)
        .text('Họ và tên:', left + 16, y + 29)
        .font(fontBold)
        .fillColor(COLORS.text)
        .text(data.student.fullName || '—', left + 78, y + 29, {
          width: contentWidth * 0.4,
        });

      doc
        .font(fontRegular)
        .fillColor(COLORS.muted)
        .text('Mã số SV:', col2X, y + 29)
        .font(fontBold)
        .fillColor(COLORS.text)
        .text(data.student.studentCode || '—', col2X + 60, y + 29);

      doc
        .font(fontRegular)
        .fillColor(COLORS.muted)
        .text('Email:', left + 16, y + 46)
        .font(fontMedium)
        .fillColor(COLORS.text)
        .text(data.student.email || '—', left + 78, y + 46, {
          width: contentWidth * 0.42,
        });

      doc
        .font(fontRegular)
        .fillColor(COLORS.muted)
        .text('Số lần thi:', col2X, y + 46)
        .font(fontBold)
        .fillColor(COLORS.text)
        .text(`${data.history.length} phiên CAT`, col2X + 60, y + 46);

      doc.y = y + 82;

      // ===== 3. KẾT QUẢ ĐÁNH GIÁ GẦN NHẤT =====
      doc
        .font(fontBold)
        .fontSize(11)
        .fillColor(COLORS.navy)
        .text('1. KẾT QUẢ ĐÁNH GIÁ GẦN NHẤT', left, doc.y);

      doc.y += 6;

      if (!data.latest) {
        doc
          .save()
          .roundedRect(left, doc.y, contentWidth, 44, 8)
          .fillAndStroke(COLORS.amberBg, '#fcd34d')
          .restore();
        doc
          .font(fontMedium)
          .fontSize(10)
          .fillColor(COLORS.amberText)
          .text(
            'Sinh viên chưa có hồ sơ năng lực (chưa hoàn thành phiên thi CAT nào).',
            left + 16,
            doc.y + 14,
          );
        doc.y += 58;
      } else {
        const latest = data.latest;
        const cefrLabel = formatCefrLabel(latest.cefrLevel);
        const thetaSign = latest.theta >= 0 ? '+' : '';
        const [ciLow, ciHigh] = latest.confidenceInterval95;

        const metricX = left + 148;
        const metricW = contentWidth - 164;
        const metricLineGap = 4;
        const verticalPadding = 28;

        const headingText = `Năng lực ước lượng (Rasch Theta): ${thetaSign}${latest.theta.toFixed(2)}  ±  ${latest.standardError.toFixed(2)} SE`;
        const metaLine1 = `Khoảng tin cậy 95% CI: [${ciLow.toFixed(2)}, ${ciHigh.toFixed(2)}]   •   Số câu hỏi: ${latest.itemsAdministered ?? '—'} câu`;
        const metaLine2 = `Hoàn thành: ${formatDateTimeVi(latest.completedAt)}`;
        const confLabel =
          (latest.cefrConfidence && CONFIDENCE_LABELS[latest.cefrConfidence]) ||
          'Đánh giá theo mô hình Rasch 1PL';
        const confidenceText = `Độ tin cậy: ${confLabel}`;
        const desc = CEFR_DESCRIPTIONS[latest.cefrLevel] ?? '';

        const headingHeight = doc
          .font(fontBold)
          .fontSize(10.5)
          .heightOfString(headingText, { width: metricW });
        const meta1Height = doc
          .font(fontRegular)
          .fontSize(9)
          .heightOfString(metaLine1, { width: metricW });
        const meta2Height = doc
          .font(fontRegular)
          .fontSize(9)
          .heightOfString(metaLine2, { width: metricW });
        const confidenceHeight = doc
          .font(fontMedium)
          .fontSize(9)
          .heightOfString(confidenceText, { width: metricW });
        const descHeight = desc
          ? doc
              .font(fontItalic)
              .fontSize(8.8)
              .heightOfString(desc, { width: metricW })
          : 0;

        const metricHeights = [
          headingHeight,
          meta1Height,
          meta2Height,
          confidenceHeight,
          ...(desc ? [descHeight] : []),
        ];
        const totalMetricsHeight =
          metricHeights.reduce((sum, height) => sum + height, 0) +
          metricLineGap * (metricHeights.length - 1);
        const cardHeight = Math.max(
          108,
          Math.ceil(totalMetricsHeight + verticalPadding),
        );

        ensureSpace(cardHeight + 14);
        const cardTop = doc.y;

        doc
          .save()
          .roundedRect(left, cardTop, contentWidth, cardHeight, 8)
          .fillAndStroke(COLORS.lightBg, COLORS.border)
          .restore();

        // Ô huy hiệu CEFR bên trái — căn giữa theo chiều dọc trong thẻ
        const badgeHeight = 78;
        const badgeTop = cardTop + (cardHeight - badgeHeight) / 2;
        doc
          .save()
          .roundedRect(left + 14, badgeTop, 118, badgeHeight, 8)
          .fill(COLORS.primary)
          .restore();

        const badgeLabelText = 'TRÌNH ĐỘ CEFR';
        const badgeLabelHeight = doc
          .font(fontMedium)
          .fontSize(8.5)
          .heightOfString(badgeLabelText, { width: 118, align: 'center' });
        const badgeCefrHeight = doc
          .font(fontBold)
          .fontSize(26)
          .heightOfString(cefrLabel, { width: 118, align: 'center' });
        const badgeContentHeight = badgeLabelHeight + 4 + badgeCefrHeight;
        const badgeLabelY =
          badgeTop + Math.max(8, (badgeHeight - badgeContentHeight) / 2);

        doc
          .font(fontMedium)
          .fontSize(8.5)
          .fillColor('#dbe1ff')
          .text(badgeLabelText, left + 14, badgeLabelY, {
            width: 118,
            align: 'center',
          });

        doc
          .font(fontBold)
          .fontSize(26)
          .fillColor(COLORS.white)
          .text(cefrLabel, left + 14, badgeLabelY + badgeLabelHeight + 4, {
            width: 118,
            align: 'center',
          });

        // Các dòng chỉ số Rasch bên phải — vẽ tuần tự theo chiều cao đo được
        let metricY = cardTop + verticalPadding / 2;
        doc
          .font(fontBold)
          .fontSize(10.5)
          .fillColor(COLORS.navy)
          .text(headingText, metricX, metricY, { width: metricW });
        metricY += headingHeight + metricLineGap;

        doc
          .font(fontRegular)
          .fontSize(9)
          .fillColor(COLORS.muted)
          .text(metaLine1, metricX, metricY, { width: metricW });
        metricY += meta1Height + metricLineGap;

        doc
          .font(fontRegular)
          .fontSize(9)
          .fillColor(COLORS.muted)
          .text(metaLine2, metricX, metricY, { width: metricW });
        metricY += meta2Height + metricLineGap;

        doc
          .font(fontMedium)
          .fontSize(9)
          .fillColor(COLORS.teal)
          .text(confidenceText, metricX, metricY, { width: metricW });
        metricY += confidenceHeight + metricLineGap;

        if (desc) {
          doc
            .font(fontItalic)
            .fontSize(8.8)
            .fillColor(COLORS.text)
            .text(desc, metricX, metricY, { width: metricW });
        }

        doc.y = cardTop + cardHeight + 14;

        // ===== 4. PHÂN TÍCH THEO KỸ NĂNG =====
        if (latest.skillProfiles.length > 0) {
          ensureSpace(105);
          doc
            .font(fontBold)
            .fontSize(11)
            .fillColor(COLORS.navy)
            .text('2. PHÂN TÍCH CHI TIẾT THEO KỸ NĂNG', left, doc.y);
          doc.y += 6;

          const tableTop = doc.y;
          const rowH = 26;
          doc
            .save()
            .roundedRect(left, tableTop, contentWidth, 24, 4)
            .fill(COLORS.navy)
            .restore();

          doc
            .font(fontBold)
            .fontSize(9)
            .fillColor(COLORS.white)
            .text('Kỹ năng', left + 12, tableTop + 7)
            .text('Số câu đúng / Tổng', left + 220, tableTop + 7, {
              width: 110,
              align: 'center',
            })
            .text('Tỷ lệ chính xác', left + 350, tableTop + 7, {
              width: 150,
              align: 'right',
            });

          let ry = tableTop + 24;
          latest.skillProfiles.forEach((sp, idx) => {
            const bg = idx % 2 === 0 ? COLORS.white : COLORS.softBg;
            doc
              .save()
              .rect(left, ry, contentWidth, rowH)
              .fillAndStroke(bg, COLORS.border)
              .restore();

            const pct = Math.round(
              (sp.accuracy <= 1 ? sp.accuracy * 100 : sp.accuracy) || 0,
            );
            const label = SKILL_LABELS[sp.skill] ?? sp.skill;

            doc
              .font(fontMedium)
              .fontSize(9.5)
              .fillColor(COLORS.text)
              .text(label, left + 12, ry + 7)
              .font(fontRegular)
              .text(
                `${sp.correctCount} / ${sp.itemsAnswered}`,
                left + 220,
                ry + 7,
                { width: 110, align: 'center' },
              );

            // Thanh tiến trình nhỏ + %
            const barX = left + 365;
            const barW = 90;
            doc
              .save()
              .roundedRect(barX, ry + 9, barW, 8, 4)
              .fill('#e2e8f0')
              .restore();
            if (pct > 0) {
              doc
                .save()
                .roundedRect(
                  barX,
                  ry + 9,
                  Math.max(6, (barW * Math.min(100, pct)) / 100),
                  8,
                  4,
                )
                .fill(pct >= 70 ? COLORS.teal : COLORS.accent)
                .restore();
            }
            doc
              .font(fontBold)
              .fontSize(9)
              .fillColor(COLORS.text)
              .text(`${pct}%`, barX + barW + 6, ry + 7, {
                width: 38,
                align: 'right',
              });

            ry += rowH;
          });

          doc.y = ry + 14;
        }

        // ===== 5. CHỦ ĐỀ CẦN CẢI THIỆN & KHUYẾN NGHỊ =====
        if (
          latest.errorPatterns.length > 0 ||
          latest.recommendations.length > 0
        ) {
          ensureSpace(95);
          doc
            .font(fontBold)
            .fontSize(11)
            .fillColor(COLORS.navy)
            .text('3. ĐIỂM CẦN CẢI THIỆN & GỢI Ý HỌC TẬP', left, doc.y);
          doc.y += 6;

          const drawBulletSection = (heading: string, items: string[]) => {
            if (items.length === 0) return;
            const headingHeight = doc
              .font(fontMedium)
              .fontSize(9.5)
              .heightOfString(heading, { width: contentWidth });
            const bulletWidth = contentWidth - 14;
            const firstBulletHeight = doc
              .font(fontRegular)
              .fontSize(9)
              .heightOfString(`•  ${items[0]}`, { width: bulletWidth });
            ensureSpace(headingHeight + 3 + firstBulletHeight);
            doc
              .font(fontMedium)
              .fontSize(9.5)
              .fillColor(COLORS.primary)
              .text(heading, left, doc.y);
            doc.y += 3;

            items.forEach((item) => {
              const bulletText = `•  ${item}`;
              const bulletHeight = doc
                .font(fontRegular)
                .fontSize(9)
                .heightOfString(bulletText, { width: bulletWidth });
              ensureSpace(bulletHeight);
              doc
                .font(fontRegular)
                .fontSize(9)
                .fillColor(COLORS.text)
                .text(bulletText, left + 10, doc.y, {
                  width: bulletWidth,
                });
            });
          };

          if (latest.errorPatterns.length > 0) {
            const errorItems = latest.errorPatterns.slice(0, 6).map((ep) => {
              const rate =
                typeof ep.errorRate === 'number'
                  ? ` — tỷ lệ sai ${Math.round(ep.errorRate <= 1 ? ep.errorRate * 100 : ep.errorRate)}%`
                  : ep.errorCount && ep.totalCount
                    ? ` — sai ${ep.errorCount}/${ep.totalCount} câu`
                    : '';
              const topicLabel = formatTopicLabel(ep.topic) || ep.topic;
              return `${topicLabel}${rate}`;
            });
            drawBulletSection('Các chủ đề hay sai:', errorItems);
            doc.y += 6;
          }

          if (latest.recommendations.length > 0) {
            const recItems = latest.recommendations
              .slice(0, 5)
              .map((rec) => formatRecommendationTopics(rec));
            drawBulletSection('Khuyến nghị lộ trình:', recItems);
          }
          doc.y += 12;
        }
      }

      // ===== 6. LỊCH SỬ CÁC PHIÊN THI CAT =====
      const historySectionNo =
        data.latest &&
        (data.latest.errorPatterns.length > 0 ||
          data.latest.recommendations.length > 0)
          ? '4'
          : data.latest && data.latest.skillProfiles.length > 0
            ? '3'
            : '2';
      const historyHeadingText = `${historySectionNo}. LỊCH SỬ ĐÁNH GIÁ CAT`;
      const historyRows = data.history.slice(0, 12).map((row) => {
        const examTitle = row.examRoundTitle || 'Kỳ thi xếp lớp';
        const thetaStr =
          row.theta != null
            ? `${row.theta >= 0 ? '+' : ''}${row.theta.toFixed(2)}${row.standardError != null ? ` (±${row.standardError.toFixed(2)})` : ''}`
            : '—';
        const cefrText = row.cefrLevel ? formatCefrLabel(row.cefrLevel) : '—';
        const statusLabel = STATUS_LABELS[row.status] ?? row.status;

        const examTitleHeight = doc
          .font(fontRegular)
          .fontSize(8.5)
          .heightOfString(examTitle, { width: 170 });
        const cefrHeight = doc
          .font(fontBold)
          .fontSize(8.5)
          .heightOfString(cefrText, { width: 48 });
        const thetaHeight = doc
          .font(fontRegular)
          .fontSize(8.5)
          .heightOfString(thetaStr, { width: 82 });
        const statusHeight = doc
          .font(fontRegular)
          .fontSize(8.5)
          .heightOfString(statusLabel, { width: 66 });
        const rowHeight = Math.max(
          24,
          Math.ceil(
            Math.max(examTitleHeight, cefrHeight, thetaHeight, statusHeight),
          ) + 12,
        );
        return { row, examTitle, thetaStr, cefrText, statusLabel, rowHeight };
      });
      const historyHeadingHeight = doc
        .font(fontBold)
        .fontSize(11)
        .heightOfString(historyHeadingText, { width: contentWidth });
      ensureSpace(
        historyHeadingHeight +
          6 +
          (historyRows.length > 0 ? 24 + historyRows[0].rowHeight : 24),
      );

      doc
        .font(fontBold)
        .fontSize(11)
        .fillColor(COLORS.navy)
        .text(historyHeadingText, left, doc.y);
      doc.y += 6;

      if (historyRows.length === 0) {
        doc
          .font(fontItalic)
          .fontSize(9.5)
          .fillColor(COLORS.muted)
          .text('Chưa có lịch sử làm bài thi nào.', left, doc.y);
        doc.y += 18;
      } else {
        const drawHistoryHeader = (topY: number): number => {
          doc
            .save()
            .roundedRect(left, topY, contentWidth, 24, 4)
            .fill(COLORS.navy)
            .restore();

          doc
            .font(fontBold)
            .fontSize(8.5)
            .fillColor(COLORS.white)
            .text('Ngày thi', left + 8, topY + 7, { width: 64 })
            .text('Kỳ thi', left + 76, topY + 7, { width: 170 })
            .text('Số câu', left + 252, topY + 7, {
              width: 46,
              align: 'center',
            })
            .text('CEFR', left + 302, topY + 7, {
              width: 48,
              align: 'center',
            })
            .text('Rasch Theta ± SE', left + 354, topY + 7, {
              width: 82,
              align: 'center',
            })
            .text('Trạng thái', left + 438, topY + 7, {
              width: 66,
              align: 'center',
            });
          return topY + 24;
        };

        let hy = drawHistoryHeader(doc.y);
        historyRows.forEach((entry, idx) => {
          const { row, examTitle, thetaStr, cefrText, statusLabel, rowHeight } =
            entry;

          if (hy + rowHeight > doc.page.height - 62) {
            doc.addPage();
            hy = drawHistoryHeader(48);
          }

          const bg = idx % 2 === 0 ? COLORS.white : COLORS.softBg;
          doc
            .save()
            .rect(left, hy, contentWidth, rowHeight)
            .fillAndStroke(bg, COLORS.border)
            .restore();

          const cellY = hy + 6;
          doc
            .font(fontRegular)
            .fontSize(8.5)
            .fillColor(COLORS.text)
            .text(formatDateVi(row.completedAt), left + 8, cellY, {
              width: 64,
            })
            .text(examTitle, left + 76, cellY, {
              width: 170,
            })
            .text(`${row.itemsAdministered}`, left + 252, cellY, {
              width: 46,
              align: 'center',
            })
            .font(fontBold)
            .fillColor(COLORS.primary)
            .text(cefrText, left + 302, cellY, {
              width: 48,
              align: 'center',
            })
            .font(fontRegular)
            .fillColor(COLORS.text)
            .text(thetaStr, left + 354, cellY, {
              width: 82,
              align: 'center',
            })
            .text(statusLabel, left + 438, cellY, {
              width: 66,
              align: 'center',
            });

          hy += rowHeight;
        });

        doc.y = hy + 16;
      }

      // ===== 7. CHỮ KÝ / XÁC NHẬN =====
      ensureSpace(64);
      const signY = doc.y + 4;
      doc
        .font(fontItalic)
        .fontSize(8.5)
        .fillColor(COLORS.subtle)
        .text(
          'Phiếu này được xuất tự động từ Hệ thống Kiểm tra Xếp lớp Tiếng Anh Thích ứng (CAT-Rasch 1PL).',
          left,
          signY,
          { width: contentWidth * 0.6 },
        );

      doc
        .font(fontBold)
        .fontSize(9)
        .fillColor(COLORS.navy)
        .text(
          'XÁC NHẬN HỌC VỤ / GIẢNG VIÊN',
          left + contentWidth * 0.62,
          signY,
          {
            width: contentWidth * 0.38,
            align: 'center',
          },
        );
      doc
        .font(fontItalic)
        .fontSize(8)
        .fillColor(COLORS.subtle)
        .text('(Ký và ghi rõ họ tên)', left + contentWidth * 0.62, signY + 14, {
          width: contentWidth * 0.38,
          align: 'center',
        });

      // ===== CHÂN TRANG SỐ TRANG =====
      const range = doc.bufferedPageRange();
      for (let i = range.start; i < range.start + range.count; i++) {
        doc.switchToPage(i);
        const prevBottomMargin = doc.page.margins.bottom;
        doc.page.margins.bottom = 0;
        doc
          .font(fontRegular)
          .fontSize(8)
          .fillColor(COLORS.subtle)
          .text(
            `Adaptive Placement Test System • MSSV: ${data.student.studentCode || 'N/A'}`,
            left,
            doc.page.height - 32,
            { width: contentWidth * 0.7, lineBreak: false },
          )
          .text(
            `Trang ${i + 1} / ${range.count}`,
            left + contentWidth * 0.7,
            doc.page.height - 32,
            { width: contentWidth * 0.3, align: 'right', lineBreak: false },
          );
        doc.page.margins.bottom = prevBottomMargin;
      }

      doc.end();
    });
  }
}
