import {
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiQuery } from '@nestjs/swagger';
import {
  CEFRLevel,
  ErrorCode,
  ItemBatchSource,
  ItemStatus,
  Skill,
} from '@apt/shared-types';
import {
  CurrentUser,
  type JwtPayload,
} from '../../../shared/decorators/current-user.decorator';
import { Roles } from '../../../shared/decorators/roles.decorator';
import { JwtAuthGuard } from '../../../shared/guards/jwt-auth.guard';
import { RolesGuard } from '../../../shared/guards/roles.guard';
import { UserRole } from '../../auth/domain/enums/user-role.enum';
import { ItemService } from '../application/services/item.service';
import { TeacherItemAccess } from '../application/services/teacher-item-access';
import {
  ItemDetailResponseDto,
  PagedItemsResponseDto,
} from './item-response.dto';

/**
 * Ngân hàng câu hỏi — CHỈ XEM (DC-32, #106).
 * UCGV02 / BR-16: TEACHER chỉ thấy và truy cập câu được phân công (reviewerId hoặc batch.confirmerId). ADMIN xem toàn bộ.
 */
@Controller('items')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
export class ItemBankController {
  constructor(
    private readonly itemService: ItemService,
    private readonly access?: TeacherItemAccess,
  ) {}

  @Get()
  @ApiQuery({ name: 'status', required: false, enum: ItemStatus })
  @ApiQuery({ name: 'skill', required: false, enum: Skill })
  @ApiQuery({ name: 'cefr', required: false, enum: CEFRLevel })
  @ApiQuery({ name: 'source', required: false, enum: ItemBatchSource })
  @ApiQuery({ name: 'q', required: false, type: String })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiOkResponse({ type: PagedItemsResponseDto })
  @Roles(UserRole.TEACHER, UserRole.ADMIN)
  async listItems(
    @CurrentUser() user: JwtPayload,
    @Query('status') status?: ItemStatus,
    @Query('skill') skill?: Skill,
    @Query('cefr') cefr?: CEFRLevel,
    @Query('source') source?: ItemBatchSource,
    @Query('q') q?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    if (status && !Object.values<string>(ItemStatus).includes(status)) {
      throw new BadRequestException('Trạng thái câu hỏi không hợp lệ');
    }
    if (skill && !Object.values<string>(Skill).includes(skill)) {
      throw new BadRequestException('Kỹ năng không hợp lệ');
    }
    if (cefr && !Object.values<string>(CEFRLevel).includes(cefr)) {
      throw new BadRequestException('Mức CEFR không hợp lệ');
    }
    if (source && !Object.values<string>(ItemBatchSource).includes(source)) {
      throw new BadRequestException('Nguồn câu hỏi không hợp lệ');
    }

    const pageNum = Math.max(1, parseInt(page || '1', 10) || 1);
    // Cap limit 1..100 (mặc định 10) để chặn truy vấn quá lớn từ client (SRS X).
    const parsedLimit = parseInt(limit ?? '', 10);
    const limitNum = Number.isFinite(parsedLimit)
      ? Math.min(100, Math.max(1, parsedLimit))
      : 10;
    const offset = (pageNum - 1) * limitNum;

    if (user?.role === UserRole.TEACHER && status === ItemStatus.AI_REJECTED) {
      return { data: [], total: 0 };
    }

    const visibleIds =
      this.access && user?.role === UserRole.TEACHER
        ? await this.access.allowedIds(user.sub)
        : undefined;
    const assignedTeacherId =
      !this.access && user?.role === UserRole.TEACHER ? user.sub : undefined;

    const result = await this.itemService.listItems({
      status: status || undefined,
      skill: skill || undefined,
      cefrTarget: cefr || undefined,
      source: source || undefined,
      q: q?.trim() || undefined,
      visibleIds,
      assignedTeacherId,
      limit: limitNum,
      offset,
    });
    return result ? { data: result.items, total: result.total } : result;
  }

  @Get(':id')
  @ApiOkResponse({ type: ItemDetailResponseDto })
  @Roles(UserRole.TEACHER, UserRole.ADMIN)
  async getItem(
    @Param('id', ParseUUIDPipe) idOrUser: string | JwtPayload,
    @CurrentUser() userOrId?: JwtPayload | string,
  ) {
    const user = (
      typeof idOrUser === 'object' ? idOrUser : userOrId
    ) as JwtPayload;
    const id = (typeof idOrUser === 'string' ? idOrUser : userOrId) as string;

    if (this.access && user?.role === UserRole.TEACHER) {
      await this.access.assertAllowed(user.sub, id);
    }

    const item = await this.itemService.getItem(id);
    if (!item) {
      throw new NotFoundException('Không tìm thấy câu hỏi');
    }
    if (
      !this.access &&
      user?.role === UserRole.TEACHER &&
      (item.status === ItemStatus.AI_REJECTED ||
        (item.reviewerId !== user.sub && item.confirmerId !== user.sub))
    ) {
      throw new ForbiddenException({
        code: ErrorCode.NOT_ASSIGNED,
        message: 'Bạn không được phân công câu hỏi này (NOT_ASSIGNED)',
      });
    }
    return item;
  }
}
