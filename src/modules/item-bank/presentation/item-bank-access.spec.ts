import { ForbiddenException } from '@nestjs/common';
import { ItemStatus } from '@apt/shared-types';
import { describe, expect, it, vi } from 'vitest';
import { ItemBankController } from './item-bank.controller';
import { UserRole } from '../../auth/domain/enums/user-role.enum';

describe('item bank access', () => {
  it('filters teachers and rejects an item outside their assignments', async () => {
    const service = { listItems: vi.fn(), getItem: vi.fn() };
    const access = {
      allowedIds: vi.fn().mockResolvedValue(['assigned']),
      assertAllowed: vi.fn().mockRejectedValue(new ForbiddenException()),
    };
    const controller = new ItemBankController(
      service as never,
      access as never,
    );
    const teacher = { sub: 'teacher', role: UserRole.TEACHER } as never;
    await controller.listItems(teacher);
    expect(service.listItems).toHaveBeenCalledWith(
      expect.objectContaining({ visibleIds: ['assigned'] }),
    );
    await expect(controller.getItem('other', teacher)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(service.getItem).not.toHaveBeenCalled();
  });

  it('T-H2: blocks TEACHER from querying AI_REJECTED in listItems and viewing AI_REJECTED in fallback getItem', async () => {
    const service = {
      listItems: vi.fn(),
      getItem: vi.fn().mockResolvedValue({
        id: 'ai-rej',
        status: ItemStatus.AI_REJECTED,
        reviewerId: 'teacher',
      }),
    };
    const controller = new ItemBankController(service as never);
    const teacher = { sub: 'teacher', role: UserRole.TEACHER } as never;

    const listRes = await controller.listItems(teacher, ItemStatus.AI_REJECTED);
    expect(listRes).toEqual({ data: [], total: 0 });
    expect(service.listItems).not.toHaveBeenCalled();

    await expect(controller.getItem('ai-rej', teacher)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
});
