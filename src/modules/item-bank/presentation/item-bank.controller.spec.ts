import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  ParseUUIDPipe,
} from '@nestjs/common';
import {
  CEFRLevel,
  ItemBatchSource,
  ItemStatus,
  Skill,
} from '@apt/shared-types';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { ItemBankController } from './item-bank.controller';
import { JwtPayload } from '../../../shared/decorators/current-user.decorator';
import { UserRole } from '../../auth/domain/enums/user-role.enum';

describe('ItemBankController', () => {
  let controller: ItemBankController;
  let itemServiceMock: any;

  const teacherUser: JwtPayload = {
    sub: 'teacher-1',
    email: 'teacher1@example.com',
    role: UserRole.TEACHER,
    mustChangePassword: false,
  };

  const adminUser: JwtPayload = {
    sub: 'admin-1',
    email: 'admin@example.com',
    role: UserRole.ADMIN,
    mustChangePassword: false,
  };

  beforeEach(() => {
    itemServiceMock = {
      listItems: vi.fn(),
      getItem: vi.fn(),
    };
    controller = new ItemBankController(itemServiceMock);
  });

  describe('listItems', () => {
    it('TEACHER: tự động truyền assignedTeacherId = user.sub để lọc câu được phân công (UCGV02/BR-16)', async () => {
      itemServiceMock.listItems.mockResolvedValue({ items: [], total: 0 });

      await controller.listItems(teacherUser);

      expect(itemServiceMock.listItems).toHaveBeenCalledWith(
        expect.objectContaining({
          assignedTeacherId: 'teacher-1',
        }),
      );
    });

    it('ADMIN: không truyền assignedTeacherId để xem toàn bộ ngân hàng câu hỏi', async () => {
      itemServiceMock.listItems.mockResolvedValue({ items: [], total: 0 });

      await controller.listItems(adminUser);

      expect(itemServiceMock.listItems).toHaveBeenCalledWith(
        expect.objectContaining({
          assignedTeacherId: undefined,
        }),
      );
    });

    it('limit mặc định = 10 khi không truyền', async () => {
      itemServiceMock.listItems.mockResolvedValue({ items: [], total: 0 });
      await controller.listItems(adminUser);
      expect(itemServiceMock.listItems).toHaveBeenCalledWith(
        expect.objectContaining({ limit: 10, offset: 0 }),
      );
    });

    it.each([
      ['999', 100],
      ['500', 100],
      ['101', 100],
      ['0', 1],
      ['-5', 1],
      ['1', 1],
      ['100', 100],
      ['abc', 10],
      ['', 10],
    ])('cap limit=%s thành %i', async (limit, expected) => {
      itemServiceMock.listItems.mockResolvedValue({ items: [], total: 0 });

      await controller.listItems(
        adminUser,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        '1',
        limit,
      );

      expect(itemServiceMock.listItems).toHaveBeenCalledWith(
        expect.objectContaining({ limit: expected }),
      );
    });

    it('offset tính theo limit đã cap (page=2, limit=999 -> offset 100)', async () => {
      itemServiceMock.listItems.mockResolvedValue({ items: [], total: 0 });

      await controller.listItems(
        adminUser,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        '2',
        '999',
      );

      expect(itemServiceMock.listItems).toHaveBeenCalledWith(
        expect.objectContaining({ limit: 100, offset: 100 }),
      );
    });

    it.each([
      ['status', ['INVALID', undefined, undefined, undefined]],
      ['skill', [undefined, 'INVALID', undefined, undefined]],
      ['cefr', [undefined, undefined, 'INVALID', undefined]],
      ['source', [undefined, undefined, undefined, 'INVALID']],
    ])(
      'ADM-M2: ném BadRequestException khi query %s không thuộc enum',
      async (_, [status, skill, cefr, source]) => {
        await expect(
          controller.listItems(
            adminUser,
            status as never,
            skill as never,
            cefr as never,
            source as never,
          ),
        ).rejects.toThrow(BadRequestException);
        expect(itemServiceMock.listItems).not.toHaveBeenCalled();
      },
    );

    it('ADM-M2: chấp nhận các enum hợp lệ kèm q, page, limit', async () => {
      itemServiceMock.listItems.mockResolvedValue({ items: [], total: 0 });

      await controller.listItems(
        adminUser,
        ItemStatus.FINAL_APPROVED,
        Skill.GRAMMAR,
        CEFRLevel.B1,
        ItemBatchSource.AI_GENERATED,
        '  tenses  ',
        '2',
        '20',
      );

      expect(itemServiceMock.listItems).toHaveBeenCalledWith(
        expect.objectContaining({
          status: ItemStatus.FINAL_APPROVED,
          skill: Skill.GRAMMAR,
          cefrTarget: CEFRLevel.B1,
          source: ItemBatchSource.AI_GENERATED,
          q: 'tenses',
          limit: 20,
          offset: 20,
        }),
      );
    });
  });

  describe('getItem', () => {
    it('TEACHER: cho phép xem nếu câu được phân công cho mình (reviewerId = teacher-1)', async () => {
      const mockItem = {
        id: 'item-1',
        content: 'Stem',
        reviewerId: 'teacher-1',
        confirmerId: 'other-teacher',
      };
      itemServiceMock.getItem.mockResolvedValue(mockItem);

      const res = await controller.getItem(teacherUser, 'item-1');
      expect(res).toEqual(mockItem);
    });

    it('TEACHER: cho phép xem nếu câu được phân công vai B (confirmerId = teacher-1)', async () => {
      const mockItem = {
        id: 'item-2',
        content: 'Stem',
        reviewerId: 'other-teacher',
        confirmerId: 'teacher-1',
      };
      itemServiceMock.getItem.mockResolvedValue(mockItem);

      const res = await controller.getItem(teacherUser, 'item-2');
      expect(res).toEqual(mockItem);
    });

    it('TEACHER: chặn xem 403 NOT_ASSIGNED nếu không được phân công câu này', async () => {
      const mockItem = {
        id: 'item-3',
        content: 'Stem',
        reviewerId: 'other-1',
        confirmerId: 'other-2',
      };
      itemServiceMock.getItem.mockResolvedValue(mockItem);

      await expect(controller.getItem(teacherUser, 'item-3')).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('ADMIN: xem được bất kỳ câu hỏi nào trong ngân hàng', async () => {
      const mockItem = {
        id: 'item-3',
        content: 'Stem',
        reviewerId: 'other-1',
        confirmerId: 'other-2',
      };
      itemServiceMock.getItem.mockResolvedValue(mockItem);

      const res = await controller.getItem(adminUser, 'item-3');
      expect(res).toEqual(mockItem);
    });

    it('ném NotFoundException (404) nếu không tìm thấy câu hỏi', async () => {
      itemServiceMock.getItem.mockResolvedValue(null);

      await expect(
        controller.getItem(teacherUser, 'not-found'),
      ).rejects.toThrow(NotFoundException);
    });

    it('GET /items/:id gắn ParseUUIDPipe cho tham số id (SRS X)', () => {
      const metadata =
        Reflect.getMetadata(
          ROUTE_ARGS_METADATA,
          ItemBankController,
          'getItem',
        ) ?? {};
      const idArg = Object.values(metadata).find(
        (entry: any) => entry.index === 0,
      ) as any;

      expect(idArg.pipes.some((pipe: any) => pipe === ParseUUIDPipe)).toBe(
        true,
      );
    });
  });
});
