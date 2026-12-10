import { Prisma } from '@prisma/client';

/**
 * Descriptor truy vấn "1 hồ sơ mới nhất mỗi sinh viên" (Q-06a).
 *
 * Dùng chung cho Phân phối CEFR, Thống kê điểm yếu và cả hai loại CSV để các
 * màn hình không lệch nhau (mỗi SV chỉ tính đúng 1 hồ sơ mới nhất).
 * Prisma sinh `DISTINCT ON (student_id)` — đúng PostgreSQL, đã chấp nhận
 * trong SRS (không portable sang DB khác).
 */
export const LATEST_PROFILE_PER_STUDENT = {
  // Tie-breaker `id` để `DISTINCT ON (student_id)` chọn ổn định khi nhiều hồ sơ
  // cùng `completed_at` (PostgreSQL không đảm bảo thứ tự nếu khoá sắp xếp trùng).
  orderBy: [
    { completedAt: Prisma.SortOrder.desc },
    { id: Prisma.SortOrder.desc },
  ],
  distinct: [Prisma.LanguageProfileScalarFieldEnum.studentId],
} satisfies Pick<Prisma.LanguageProfileFindManyArgs, 'orderBy' | 'distinct'>;
