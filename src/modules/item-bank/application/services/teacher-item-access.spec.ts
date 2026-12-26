import { describe, expect, it, vi } from 'vitest';
import { TeacherItemAccess } from './teacher-item-access';
describe('quyền xem câu của GV', () => {
  it('B thấy từng câu đã duyệt theo người xác nhận hiện tại của lô', async () => {
    const findMany = vi
      .fn()
      .mockResolvedValue([{ id: 'own-a' }, { id: 'own-b' }]);
    const access = new TeacherItemAccess({ item: { findMany } } as never);
    expect(await access.allowedIds('me')).toEqual(['own-a', 'own-b']);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          OR: [
            { reviewerId: 'me', status: { not: 'AI_REJECTED' } },
            {
              batch: { confirmerId: 'me' },
              status: {
                in: ['FIRST_APPROVED', 'SECOND_APPROVED', 'FINAL_APPROVED'],
              },
            },
          ],
        },
      }),
    );
  });
  it('chặn xem câu không thuộc phân công', async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    const access = new TeacherItemAccess({ item: { findMany } } as never);
    await expect(access.assertAllowed('me', 'not-mine')).rejects.toThrow();
  });

  it('cho phép GV đọc chi tiết câu nghi trùng gắn trên câu được phân công', async () => {
    const findMany = vi.fn().mockResolvedValue([{ id: 'own-a' }]);
    const findFirst = vi.fn().mockResolvedValue({ id: 'check-1' });
    const access = new TeacherItemAccess({
      item: { findMany },
      itemCheckResult: { findFirst },
    } as never);
    await expect(
      access.assertAllowed('me', 'dup-item-1'),
    ).resolves.toBeUndefined();
    expect(findFirst).toHaveBeenCalledWith({
      where: {
        itemId: { in: ['own-a'] },
        suspectedDuplicateId: 'dup-item-1',
        suspectedDuplicate: { status: { not: 'AI_REJECTED' } },
      },
      select: { id: true },
    });
  });

  it('vẫn chặn câu không phải nghi trùng của câu được phân công', async () => {
    const findMany = vi.fn().mockResolvedValue([{ id: 'own-a' }]);
    const findFirst = vi.fn().mockResolvedValue(null);
    const access = new TeacherItemAccess({
      item: { findMany },
      itemCheckResult: { findFirst },
    } as never);
    await expect(
      access.assertAllowed('me', 'unrelated-item'),
    ).rejects.toThrow();
  });
});
