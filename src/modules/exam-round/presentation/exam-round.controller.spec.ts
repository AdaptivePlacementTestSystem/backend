import { ParseUUIDPipe, ValidationPipe } from '@nestjs/common';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { describe, expect, it } from 'vitest';
import { ROLES_KEY } from '../../../shared/decorators/roles.decorator';
import { UserRole } from '../../auth/domain/enums/user-role.enum';
import { AddParticipantDto } from '../application/dto/add-participant.dto';
import { AddParticipantsBulkDto } from '../application/dto/add-participants-bulk.dto';
import { CreateExamRoundDto } from '../application/dto/create-exam-round.dto';
import { UpdateExamRoundDto } from '../application/dto/update-exam-round.dto';
import { ExamRoundController } from './exam-round.controller';

const pipe = new ValidationPipe({
  whitelist: true,
  transform: true,
  forbidNonWhitelisted: true,
});
const valid = {
  name: 'Kỳ thi',
  opensAt: '2026-10-24T01:00:00.000Z',
  closesAt: '2026-10-24T03:00:00.000Z',
  durationMinutes: 45,
};
const validate = (value: unknown) =>
  pipe.transform(value, { type: 'body', metatype: CreateExamRoundDto });

describe('Admin exam round endpoints', () => {
  it('restricts list and create to ADMIN', () => {
    expect(
      Reflect.getMetadata(
        ROLES_KEY,
        Object.getOwnPropertyDescriptor(ExamRoundController.prototype, 'list')!
          .value,
      ),
    ).toEqual([UserRole.ADMIN]);
    expect(
      Reflect.getMetadata(
        ROLES_KEY,
        Object.getOwnPropertyDescriptor(
          ExamRoundController.prototype,
          'create',
        )!.value,
      ),
    ).toEqual([UserRole.ADMIN]);
  });
  it('restricts updates and publish to ADMIN', () => {
    expect(
      Reflect.getMetadata(
        ROLES_KEY,
        Object.getOwnPropertyDescriptor(
          ExamRoundController.prototype,
          'update',
        )!.value,
      ),
    ).toEqual([UserRole.ADMIN]);
    expect(
      Reflect.getMetadata(
        ROLES_KEY,
        Object.getOwnPropertyDescriptor(
          ExamRoundController.prototype,
          'publish',
        )!.value,
      ),
    ).toEqual([UserRole.ADMIN]);
  });

  it('Q2(b): restricts getExamRoundDetail to STUDENT and ADMIN (excludes TEACHER)', () => {
    expect(
      Reflect.getMetadata(
        ROLES_KEY,
        Object.getOwnPropertyDescriptor(
          ExamRoundController.prototype,
          'getExamRoundDetail',
        )!.value,
      ),
    ).toEqual([UserRole.STUDENT, UserRole.ADMIN]);
  });
  it('validates partial updates and rejects null or unrecognized fields', async () => {
    const run = (value: unknown) =>
      pipe.transform(value, { type: 'body', metatype: UpdateExamRoundDto });
    await expect(run({ closesAt: valid.closesAt })).resolves.toBeInstanceOf(
      UpdateExamRoundDto,
    );
    for (const value of [
      { opensAt: null },
      { durationMinutes: 4 },
      { status: 'OPEN' },
      { name: '' },
    ]) {
      await expect(run(value)).rejects.toBeDefined();
    }
  });
  it('gắn ParseUUIDPipe cho :id/session/current (SRS X)', () => {
    const metadata =
      Reflect.getMetadata(
        ROUTE_ARGS_METADATA,
        ExamRoundController,
        'getCurrentSession',
      ) ?? {};
    const idArg = Object.values(metadata).find(
      (entry: any) => entry.index === 0,
    ) as any;

    expect(idArg.pipes.some((pipe: any) => pipe === ParseUUIDPipe)).toBe(true);
  });

  it('validates required fields, duration bounds and forbids fields outside the schema', async () => {
    await expect(validate(valid)).resolves.toBeInstanceOf(CreateExamRoundDto);
    for (const invalid of [
      { ...valid, durationMinutes: 4 },
      { ...valid, durationMinutes: 181 },
      { ...valid, durationMinutes: 45.5 },
      { ...valid, opensAt: 'invalid' },
      { ...valid, name: '' },
      { ...valid, status: 'OPEN' },
      { ...valid, code: 'DEMO' },
    ]) {
      await expect(validate(invalid)).rejects.toBeDefined();
    }
  });
  it('restricts addParticipant to ADMIN and validates AddParticipantDto', async () => {
    expect(
      Reflect.getMetadata(
        ROLES_KEY,
        Object.getOwnPropertyDescriptor(
          ExamRoundController.prototype,
          'addParticipant',
        )!.value,
      ),
    ).toEqual([UserRole.ADMIN]);
    const run = (value: unknown) =>
      pipe.transform(value, { type: 'body', metatype: AddParticipantDto });
    await expect(
      run({ studentCode: '22110001', note: 'Bổ sung' }),
    ).resolves.toBeInstanceOf(AddParticipantDto);
    await expect(run({ studentCode: '22110001' })).resolves.toBeInstanceOf(
      AddParticipantDto,
    );
    for (const invalid of [
      { studentCode: '' },
      { studentCode: 'x'.repeat(51) },
      { studentCode: '22110001', note: 'x'.repeat(256) },
      { studentCode: '22110001', extra: true },
    ]) {
      await expect(run(invalid)).rejects.toBeDefined();
    }
  });
  it('restricts addParticipantsBulk to ADMIN and validates AddParticipantsBulkDto', async () => {
    expect(
      Reflect.getMetadata(
        ROLES_KEY,
        Object.getOwnPropertyDescriptor(
          ExamRoundController.prototype,
          'addParticipantsBulk',
        )!.value,
      ),
    ).toEqual([UserRole.ADMIN]);
    const run = (value: unknown) =>
      pipe.transform(value, { type: 'body', metatype: AddParticipantsBulkDto });
    await expect(
      run({ studentCodes: ['SV001', 'SV002'], note: 'Bổ sung' }),
    ).resolves.toBeInstanceOf(AddParticipantsBulkDto);
    await expect(run({ studentCodes: ['SV001'] })).resolves.toBeInstanceOf(
      AddParticipantsBulkDto,
    );
    const overLimit = Array.from({ length: 201 }, (_, i) => `SV${i}`);
    for (const invalid of [
      { studentCodes: [] },
      { studentCodes: overLimit },
      { studentCodes: [''] },
      { studentCodes: ['x'.repeat(51)] },
      { studentCodes: ['SV001'], note: 'x'.repeat(256) },
      { studentCodes: ['SV001'], extra: true },
      { studentCodes: 'SV001' },
    ]) {
      await expect(run(invalid)).rejects.toBeDefined();
    }
  });
});
