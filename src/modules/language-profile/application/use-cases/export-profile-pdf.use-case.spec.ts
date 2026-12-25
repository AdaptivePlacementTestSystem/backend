import { describe, it, expect, vi } from 'vitest';
import { ExportProfilePdfUseCase } from './export-profile-pdf.use-case';
import { PdfKitProfileGenerator } from '../../infrastructure/pdf/pdfkit-profile.generator';

describe('ExportProfilePdfUseCase', () => {
  it('tạo file PDF hợp lệ với tên chuẩn phieu-ho-so-nang-luc-{MSSV}-{YYYYMMDD-HHmm}.pdf', async () => {
    const getProfileUseCase = {
      execute: vi.fn().mockResolvedValue({
        student: {
          id: 'u1',
          studentCode: '22110001',
          fullName: 'Nguyễn Văn An',
          email: 'an@student.edu.vn',
        },
        latest: {
          sessionId: 's1',
          completedAt: '2026-12-20T08:30:00.000Z',
          cefrLevel: 'B1',
          cefrConfidence: 'HIGH',
          ability: {
            theta: 0.45,
            standardError: 0.38,
            confidenceInterval95: [-0.29, 1.19],
          },
          meta: {
            stoppingReason: 'SE_THRESHOLD',
            itemsAdministered: 14,
          },
          skillProfiles: [
            {
              skill: 'VOCABULARY',
              itemsAnswered: 7,
              correctCount: 5,
              accuracy: 0.71,
            },
            {
              skill: 'GRAMMAR',
              itemsAnswered: 7,
              correctCount: 4,
              accuracy: 0.57,
            },
          ],
          errorPatterns: [
            { topic: 'Mệnh đề quan hệ', errorCount: 2, totalCount: 3 },
          ],
          aiRecommendations: ['Ôn tập các dạng câu điều kiện loại 2 và 3.'],
        },
        history: [
          {
            sessionId: 's1',
            examRoundId: 'r1',
            examRoundTitle: 'Kỳ thi Đầu vào HK1 2026',
            startedAt: new Date('2026-12-20T08:00:00.000Z'),
            completedAt: new Date('2026-12-20T08:30:00.000Z'),
            itemsAdministered: 14,
            cefrLevel: 'B1',
            theta: 0.45,
            standardError: 0.38,
            status: 'COMPLETED',
            stoppingReason: 'SE_THRESHOLD',
          },
        ],
      }),
    } as any;

    const useCase = new ExportProfilePdfUseCase(
      getProfileUseCase,
      new PdfKitProfileGenerator(),
    );
    const { buffer, filename } = await useCase.execute('u1');

    expect(filename).toMatch(
      /^phieu-ho-so-nang-luc-22110001-\d{8}-\d{4}\.pdf$/,
    );
    expect(buffer.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(buffer.byteLength).toBeGreaterThan(2000);
  });
});
