import { effectiveStatus } from '../../domain/effective-status';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { ExamRoundStatus, UserRole } from '@apt/shared-types';
import { PrismaService } from '../../../../shared/prisma/prisma.service';
import { AddParticipantDto } from '../dto/add-participant.dto';
import { AddParticipantsBulkDto } from '../dto/add-participants-bulk.dto';
import { CreateExamRoundDto } from '../dto/create-exam-round.dto';
import { UpdateExamRoundDto } from '../dto/update-exam-round.dto';

@Injectable()
export class AdminExamRoundsUseCase {
  constructor(private readonly prisma: PrismaService) {}

  private async lockOpenRoundForRoster(
    tx: Prisma.TransactionClient,
    roundId: string,
    closedMessage: string,
  ) {
    await tx.$queryRaw`SELECT id FROM exam_rounds WHERE id = ${roundId}::uuid FOR UPDATE`;
    const round = await tx.examRound.findUnique({ where: { id: roundId } });
    if (!round) throw new NotFoundException('Không tìm thấy kỳ thi');
    if (effectiveStatus(round, new Date()) === ExamRoundStatus.CLOSED) {
      throw new ConflictException(closedMessage);
    }
    return round;
  }

  async addParticipant(roundId: string, dto: AddParticipantDto) {
    const studentCode = dto.studentCode.trim();
    if (!studentCode) {
      throw new BadRequestException('MSSV không được để trống');
    }
    const note = dto.note?.trim() || null;
    return this.prisma.$transaction(async (tx) => {
      await this.lockOpenRoundForRoster(
        tx,
        roundId,
        'Không thể thêm thí sinh vào kỳ đã đóng',
      );
      const profile = await tx.studentProfile.findFirst({
        where: {
          studentCode,
          user: { role: UserRole.STUDENT },
        },
        select: {
          userId: true,
          studentCode: true,
          user: { select: { fullName: true } },
        },
      });
      if (!profile) {
        throw new NotFoundException('Không tìm thấy sinh viên với MSSV này');
      }
      const existing = await tx.examRoundParticipant.findUnique({
        where: { roundId_studentId: { roundId, studentId: profile.userId } },
      });
      if (existing) {
        throw new ConflictException('Sinh viên đã có trong danh sách kỳ thi');
      }
      const created = await tx.examRoundParticipant.create({
        data: {
          roundId,
          studentId: profile.userId,
          note,
        },
      });
      return {
        studentId: profile.userId,
        studentCode: profile.studentCode,
        fullName: profile.user.fullName,
        note: created.note,
        addedAt: created.addedAt,
      };
    });
  }

  async addParticipantsBulk(roundId: string, dto: AddParticipantsBulkDto) {
    const seenCodes = new Set<string>();
    const uniqueCodes: string[] = [];
    for (const raw of dto.studentCodes) {
      const code = raw.trim();
      if (code && !seenCodes.has(code)) {
        seenCodes.add(code);
        uniqueCodes.push(code);
      }
    }
    if (!uniqueCodes.length) {
      throw new BadRequestException('Danh sách MSSV không được để trống');
    }
    const note = dto.note?.trim() || null;
    return this.prisma.$transaction(async (tx) => {
      await this.lockOpenRoundForRoster(
        tx,
        roundId,
        'Không thể thêm thí sinh vào kỳ đã đóng',
      );
      const profiles = await tx.studentProfile.findMany({
        where: {
          studentCode: { in: uniqueCodes },
          user: { role: UserRole.STUDENT },
        },
        select: {
          userId: true,
          studentCode: true,
          user: { select: { fullName: true } },
        },
      });
      const byCode = new Map(profiles.map((p) => [p.studentCode, p]));
      const existingIds = new Set(
        profiles.length
          ? (
              await tx.examRoundParticipant.findMany({
                where: {
                  roundId,
                  studentId: { in: profiles.map((p) => p.userId) },
                },
                select: { studentId: true },
              })
            ).map((row) => row.studentId)
          : [],
      );
      const notFound: string[] = [];
      const alreadyInRound: { studentCode: string; fullName: string }[] = [];
      const toCreate: typeof profiles = [];
      const queuedUserIds = new Set<string>();
      for (const code of uniqueCodes) {
        const profile = byCode.get(code);
        if (!profile) {
          notFound.push(code);
          continue;
        }
        if (existingIds.has(profile.userId)) {
          alreadyInRound.push({
            studentCode: profile.studentCode,
            fullName: profile.user.fullName,
          });
          continue;
        }
        if (queuedUserIds.has(profile.userId)) continue;
        queuedUserIds.add(profile.userId);
        toCreate.push(profile);
      }
      const addedAt = new Date();
      if (toCreate.length > 0) {
        await tx.examRoundParticipant.createMany({
          data: toCreate.map((profile) => ({
            roundId,
            studentId: profile.userId,
            note,
            addedAt,
          })),
        });
      }
      return {
        added: toCreate.map((profile) => ({
          studentId: profile.userId,
          studentCode: profile.studentCode,
          fullName: profile.user.fullName,
          note,
          addedAt,
        })),
        alreadyInRound,
        notFound,
      };
    });
  }

  async removeParticipant(roundId: string, studentId: string) {
    return this.prisma.$transaction(async (tx) => {
      const round = await this.lockOpenRoundForRoster(
        tx,
        roundId,
        'Không thể gỡ thí sinh khỏi kỳ đã đóng',
      );
      const participant = await tx.examRoundParticipant.findUnique({
        where: { roundId_studentId: { roundId, studentId } },
      });
      if (!participant)
        throw new NotFoundException('Không tìm thấy thí sinh trong kỳ');
      if (
        await tx.testSession.count({
          where: { examRoundId: roundId, studentId },
        })
      )
        throw new ConflictException('Không thể gỡ thí sinh đã có phiên thi');
      if (
        effectiveStatus(round, new Date()) !== ExamRoundStatus.DRAFT &&
        (await tx.examRoundParticipant.count({ where: { roundId } })) <= 1
      )
        throw new ConflictException(
          'Kỳ đã công bố phải có ít nhất một thí sinh',
        );
      await tx.examRoundParticipant.delete({
        where: { roundId_studentId: { roundId, studentId } },
      });
      return { removed: true };
    });
  }

  async list() {
    const now = new Date();
    const rounds = await this.prisma.examRound.findMany({
      include: { _count: { select: { participants: true } } },
      orderBy: { createdAt: 'desc' },
    });
    return rounds.map(({ _count, ...round }) => ({
      ...round,
      participantCount: _count.participants,
      effectiveStatus: effectiveStatus(round, now),
    }));
  }

  async create(dto: CreateExamRoundDto, createdById: string) {
    const name = dto.name.trim();
    const opensAt = new Date(dto.opensAt);
    const closesAt = new Date(dto.closesAt);
    if (
      !name ||
      !Number.isFinite(opensAt.getTime()) ||
      !Number.isFinite(closesAt.getTime()) ||
      closesAt <= opensAt
    ) {
      throw new BadRequestException(
        'Tên kỳ thi và khung thời gian không hợp lệ',
      );
    }
    if (dto.durationMinutes * 60000 > closesAt.getTime() - opensAt.getTime()) {
      throw new BadRequestException(
        'Thời lượng không được vượt quá khung thời gian kỳ thi',
      );
    }
    return this.prisma.examRound.create({
      data: {
        name,
        opensAt,
        closesAt,
        durationMinutes: dto.durationMinutes,
        createdById,
      },
    });
  }

  async update(id: string, dto: UpdateExamRoundDto) {
    if (Object.values(dto).every((value) => value === undefined)) {
      throw new BadRequestException('Không có thông tin cần cập nhật');
    }
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM exam_rounds WHERE id = ${id}::uuid FOR UPDATE`;
      const round = await tx.examRound.findUnique({ where: { id } });
      if (!round) throw new NotFoundException('Không tìm thấy kỳ thi');
      const now = new Date();
      const status = effectiveStatus(round, now);
      if (status === ExamRoundStatus.CLOSED) {
        throw new ConflictException('Kỳ thi đã đóng không được sửa');
      }
      if (
        status !== ExamRoundStatus.DRAFT &&
        (dto.name !== undefined || dto.durationMinutes !== undefined)
      ) {
        throw new ConflictException('Kỳ đã công bố chỉ được sửa thời gian');
      }
      const opensAt =
        dto.opensAt === undefined ? round.opensAt : new Date(dto.opensAt);
      const closesAt =
        dto.closesAt === undefined ? round.closesAt : new Date(dto.closesAt);
      const durationMinutes = dto.durationMinutes ?? round.durationMinutes;
      const name = dto.name === undefined ? round.name : dto.name.trim();
      if (
        !name ||
        !Number.isFinite(opensAt.getTime()) ||
        !Number.isFinite(closesAt.getTime()) ||
        closesAt <= opensAt ||
        durationMinutes * 60000 > closesAt.getTime() - opensAt.getTime()
      ) {
        throw new BadRequestException(
          'Tên kỳ thi và khung thời gian không hợp lệ',
        );
      }
      if (status === ExamRoundStatus.SCHEDULED && opensAt <= now) {
        throw new ConflictException('Thời điểm mở phải ở tương lai');
      }
      if (
        status === ExamRoundStatus.OPEN &&
        (dto.opensAt !== undefined ||
          (dto.closesAt !== undefined && closesAt <= round.closesAt))
      ) {
        throw new ConflictException(
          'Kỳ đang mở chỉ được kéo dài thời điểm đóng',
        );
      }
      return tx.examRound.update({
        where: { id },
        data: { name, opensAt, closesAt, durationMinutes },
      });
    });
  }

  async publish(id: string) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM exam_rounds WHERE id = ${id}::uuid FOR UPDATE`;
      const round = await tx.examRound.findUnique({ where: { id } });
      if (!round) throw new NotFoundException('Không tìm thấy kỳ thi');
      const now = new Date();
      if (effectiveStatus(round, now) !== ExamRoundStatus.DRAFT) {
        throw new ConflictException(
          'Chỉ có thể công bố kỳ thi đang ở trạng thái bản nháp',
        );
      }
      if (round.closesAt <= now) {
        throw new ConflictException(
          'Không thể công bố kỳ thi đã quá thời gian đóng',
        );
      }
      if (
        round.closesAt <= round.opensAt ||
        round.durationMinutes < 5 ||
        round.durationMinutes > 180 ||
        round.durationMinutes * 60000 >
          round.closesAt.getTime() - round.opensAt.getTime()
      ) {
        throw new ConflictException('Khung thời gian kỳ thi không hợp lệ');
      }
      const count = await tx.examRoundParticipant.count({
        where: { roundId: id },
      });
      if (count === 0)
        throw new ConflictException('Kỳ thi cần ít nhất một thí sinh');
      const nextStatus =
        round.opensAt <= now ? ExamRoundStatus.OPEN : ExamRoundStatus.SCHEDULED;
      return tx.examRound.update({
        where: { id },
        data: { status: nextStatus },
      });
    });
  }

  async close(id: string) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM exam_rounds WHERE id = ${id}::uuid FOR UPDATE`;
      const round = await tx.examRound.findUnique({ where: { id } });
      if (!round) throw new NotFoundException('Không tìm thấy kỳ thi');
      const status = effectiveStatus(round, new Date());
      if (status !== ExamRoundStatus.DRAFT && status !== ExamRoundStatus.OPEN) {
        throw new ConflictException('Chỉ hủy kỳ nháp hoặc đóng kỳ đang mở');
      }
      return tx.examRound.update({
        where: { id },
        data: { status: ExamRoundStatus.CLOSED },
      });
    });
  }
}
