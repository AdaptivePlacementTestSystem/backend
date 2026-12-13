import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PrismaUserRepository } from './prisma-user.repository';
import { UserEntity } from '../../domain/entities/user.entity';
import { UserRole } from '../../domain/enums/user-role.enum';
import { AuthProviderType } from '../../domain/enums/auth-provider-type.enum';
import { DuplicateAccountError } from '../../domain/errors/duplicate-account.error';
import type {
  AccountKind,
  AccountProfile,
  AccountQuery,
} from '../../domain/repositories/account.types';

/** Prisma giả lập tối thiểu cho các delegate mà repository dùng. */
function fakePrisma() {
  const prisma: any = {
    user: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      upsert: vi.fn(),
      count: vi.fn(),
    },
    studentProfile: { findUnique: vi.fn(), findMany: vi.fn() },
    teacherProfile: { findUnique: vi.fn(), findMany: vi.fn() },
    $executeRaw: vi.fn(),
  };
  prisma.$transaction = vi.fn(async (arg: unknown) =>
    Array.isArray(arg) ? Promise.all(arg) : (arg as any)(prisma),
  );
  return prisma;
}

function rawUser(overrides: Record<string, unknown> = {}) {
  return {
    id: 'u-1',
    email: 'a@b.com',
    fullName: 'Nguyễn Văn A',
    role: UserRole.STUDENT,
    passwordHash: 'argon2-hash',
    authProvider: AuthProviderType.LOCAL,
    externalId: null,
    mustChangePassword: false,
    isActive: true,
    passwordChangedAt: null,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

function newUser(): UserEntity {
  return new UserEntity(
    'u-1',
    'a@b.com',
    'Nguyễn Văn A',
    UserRole.STUDENT,
    'argon2-hash',
    AuthProviderType.LOCAL,
    null,
    false,
    true,
    null,
    new Date('2026-01-01T00:00:00.000Z'),
  );
}

describe('PrismaUserRepository', () => {
  let prisma: ReturnType<typeof fakePrisma>;
  let repository: PrismaUserRepository;

  beforeEach(() => {
    prisma = fakePrisma();
    repository = new PrismaUserRepository(prisma as any);
  });

  const studentProfile: AccountProfile = {
    kind: 'STUDENT',
    studentCode: 'SV001',
  };
  const teacherProfile: AccountProfile = {
    kind: 'TEACHER',
    teacherCode: 'GV001',
  };

  const findDuplicateField = async (
    target: unknown,
    kind: AccountKind,
  ): Promise<string | undefined> => {
    prisma.user.create.mockRejectedValueOnce({
      code: 'P2002',
      meta: { target },
    });
    const error = await repository
      .createAccount(
        newUser() as UserEntity,
        kind === 'STUDENT' ? studentProfile : teacherProfile,
      )
      .catch((e) => e);

    expect(error).toBeInstanceOf(DuplicateAccountError);
    return (error as DuplicateAccountError).field;
  };

  describe('truy vấn người dùng', () => {
    it('findById trả entity khi tìm thấy, null khi không có', async () => {
      prisma.user.findUnique.mockResolvedValueOnce(rawUser());

      const user = await repository.findById('u-1');

      expect(prisma.user.findUnique).toHaveBeenCalledWith({
        where: { id: 'u-1' },
      });
      expect(user).toBeInstanceOf(UserEntity);
      expect(user).toMatchObject({
        id: 'u-1',
        email: 'a@b.com',
        role: UserRole.STUDENT,
      });

      prisma.user.findUnique.mockResolvedValueOnce(null);
      await expect(repository.findById('missing')).resolves.toBeNull();
    });

    it('findByEmail tra cứu theo email duy nhất', async () => {
      prisma.user.findUnique.mockResolvedValueOnce(rawUser());

      await expect(repository.findByEmail('a@b.com')).resolves.toMatchObject({
        email: 'a@b.com',
      });
      expect(prisma.user.findUnique).toHaveBeenCalledWith({
        where: { email: 'a@b.com' },
      });

      prisma.user.findUnique.mockResolvedValueOnce(null);
      await expect(repository.findByEmail('no@b.com')).resolves.toBeNull();
    });

    it('findByExternalId tra cứu theo provider + externalId', async () => {
      prisma.user.findFirst.mockResolvedValueOnce(
        rawUser({ authProvider: AuthProviderType.GOOGLE, externalId: 'g-1' }),
      );

      const user = await repository.findByExternalId('GOOGLE', 'g-1');

      expect(prisma.user.findFirst).toHaveBeenCalledWith({
        where: { authProvider: 'GOOGLE', externalId: 'g-1' },
      });
      expect(user?.externalId).toBe('g-1');

      prisma.user.findFirst.mockResolvedValueOnce(null);
      await expect(
        repository.findByExternalId('GOOGLE', 'unknown'),
      ).resolves.toBeNull();
    });

    it('findByStudentCode đi qua hồ sơ sinh viên', async () => {
      prisma.studentProfile.findUnique.mockResolvedValueOnce({
        studentCode: 'SV001',
        user: rawUser(),
      });

      const user = await repository.findByStudentCode('SV001');

      expect(prisma.studentProfile.findUnique).toHaveBeenCalledWith({
        where: { studentCode: 'SV001' },
        include: { user: true },
      });
      expect(user?.id).toBe('u-1');

      prisma.studentProfile.findUnique.mockResolvedValueOnce(null);
      await expect(repository.findByStudentCode('NONE')).resolves.toBeNull();
    });

    it('findByTeacherCode đi qua hồ sơ giảng viên', async () => {
      prisma.teacherProfile.findUnique.mockResolvedValueOnce({
        teacherCode: 'GV001',
        user: rawUser({ role: UserRole.TEACHER }),
      });

      const user = await repository.findByTeacherCode('GV001');

      expect(prisma.teacherProfile.findUnique).toHaveBeenCalledWith({
        where: { teacherCode: 'GV001' },
        include: { user: true },
      });
      expect(user?.role).toBe(UserRole.TEACHER);

      prisma.teacherProfile.findUnique.mockResolvedValueOnce(null);
      await expect(repository.findByTeacherCode('NONE')).resolves.toBeNull();
    });
  });

  describe('ghi người dùng', () => {
    it('save upsert đầy đủ các trường và trả entity đã lưu', async () => {
      const user = new UserEntity(
        'u-1',
        'a@b.com',
        'Nguyễn Văn A',
        UserRole.STUDENT,
        'argon2-hash',
        AuthProviderType.LOCAL,
        null,
        true,
        false,
        new Date('2026-02-01T00:00:00.000Z'),
      );
      prisma.user.upsert.mockResolvedValueOnce(rawUser());

      await expect(repository.save(user)).resolves.toBeInstanceOf(UserEntity);

      const args = prisma.user.upsert.mock.calls[0][0];
      expect(args.where).toEqual({ id: 'u-1' });
      expect(args.create).toMatchObject({
        id: 'u-1',
        email: 'a@b.com',
        fullName: 'Nguyễn Văn A',
        role: UserRole.STUDENT,
        passwordHash: 'argon2-hash',
        authProvider: AuthProviderType.LOCAL,
        mustChangePassword: true,
        isActive: false,
      });
      expect(args.update).toMatchObject({
        email: 'a@b.com',
        mustChangePassword: true,
        isActive: false,
      });
    });

    it('updatePassword mặc định bỏ cờ mustChangePassword và đặt thời điểm đổi', async () => {
      prisma.user.update.mockResolvedValueOnce(rawUser());

      await repository.updatePassword('u-1', 'new-hash');

      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'u-1' },
        data: {
          passwordHash: 'new-hash',
          mustChangePassword: false,
          passwordChangedAt: expect.any(Date),
        },
      });
    });

    it('updatePassword giữ cờ mustChangePassword khi được yêu cầu', async () => {
      prisma.user.update.mockResolvedValueOnce(rawUser());

      await repository.updatePassword('u-1', 'new-hash', {
        mustChangePassword: true,
      });

      expect(prisma.user.update.mock.calls[0][0].data).toMatchObject({
        mustChangePassword: true,
      });
    });
  });

  describe('createAccount', () => {
    it('tạo sinh viên kèm hồ sơ MSSV trong cùng một lệnh ghi', async () => {
      prisma.user.create.mockResolvedValueOnce(
        rawUser({
          studentProfile: { studentCode: 'SV001' },
          teacherProfile: null,
        }),
      );

      const record = await repository.createAccount(
        newUser() as UserEntity,
        studentProfile,
      );

      const data = prisma.user.create.mock.calls[0][0].data;
      expect(data.studentProfile).toEqual({
        create: { studentCode: 'SV001' },
      });
      expect(data.teacherProfile).toBeUndefined();
      expect(record).toEqual({
        user: expect.any(UserEntity),
        profile: studentProfile,
      });
    });

    it('tạo giảng viên kèm hồ sơ mã GV', async () => {
      prisma.user.create.mockResolvedValueOnce(
        rawUser({
          role: UserRole.TEACHER,
          studentProfile: null,
          teacherProfile: { teacherCode: 'GV001' },
        }),
      );

      const record = await repository.createAccount(
        newUser() as UserEntity,
        teacherProfile,
      );

      const data = prisma.user.create.mock.calls[0][0].data;
      expect(data.teacherProfile).toEqual({
        create: { teacherCode: 'GV001' },
      });
      expect(data.studentProfile).toBeUndefined();
      expect(record.profile).toEqual(teacherProfile);
    });

    it('ánh xạ P2002 sang DuplicateAccountError đúng trường', async () => {
      await expect(findDuplicateField(['email'], 'STUDENT')).resolves.toBe(
        'email',
      );
      await expect(
        findDuplicateField('users_email_key', 'TEACHER'),
      ).resolves.toBe('email');
      await expect(
        findDuplicateField(['student_code'], 'STUDENT'),
      ).resolves.toBe('studentCode');
      await expect(
        findDuplicateField(['teacher_code'], 'TEACHER'),
      ).resolves.toBe('teacherCode');
    });

    it('P2002 không nêu rõ cột thì suy ra theo loại tài khoản', async () => {
      await expect(findDuplicateField([], 'STUDENT')).resolves.toBe(
        'studentCode',
      );
      await expect(findDuplicateField(undefined, 'TEACHER')).resolves.toBe(
        'teacherCode',
      );
    });

    it('lỗi không phải P2002 được ném lại nguyên vẹn', async () => {
      const dbError = new Error('connection lost');
      prisma.user.create.mockRejectedValueOnce(dbError);

      await expect(
        repository.createAccount(newUser() as UserEntity, studentProfile),
      ).rejects.toBe(dbError);
    });
  });

  describe('quản lý tài khoản của Admin', () => {
    it('findAccountById lọc đúng vai trò và trả mã hồ sơ tương ứng', async () => {
      prisma.user.findFirst.mockResolvedValueOnce(
        rawUser({ studentProfile: { studentCode: 'SV001' } }),
      );

      const student = await repository.findAccountById('u-1', 'STUDENT');

      expect(prisma.user.findFirst).toHaveBeenCalledWith({
        where: { id: 'u-1', role: { in: ['STUDENT'] } },
        include: { studentProfile: true, teacherProfile: true },
      });
      expect(student?.profile).toEqual({
        kind: 'STUDENT',
        studentCode: 'SV001',
      });

      prisma.user.findFirst.mockResolvedValueOnce(
        rawUser({
          role: UserRole.TEACHER,
          teacherProfile: { teacherCode: 'GV001' },
        }),
      );
      const teacher = await repository.findAccountById('u-2', 'TEACHER');
      expect(teacher?.profile).toEqual({
        kind: 'TEACHER',
        teacherCode: 'GV001',
      });

      prisma.user.findFirst.mockResolvedValueOnce(null);
      await expect(
        repository.findAccountById('missing', 'STUDENT'),
      ).resolves.toBeNull();
    });

    it('findAccountById dùng mã rỗng khi hồ sơ chưa tồn tại', async () => {
      prisma.user.findFirst.mockResolvedValueOnce(
        rawUser({ role: UserRole.ADMIN }),
      );

      const record = await repository.findAccountById('admin', 'TEACHER');

      expect(record?.profile).toEqual({ kind: 'TEACHER', teacherCode: '' });
    });

    it('findAccounts dựng bộ lọc tìm kiếm và phân trang, trả tổng số', async () => {
      const query: AccountQuery = {
        kind: 'STUDENT',
        q: '  nguyễn  ',
        excludeUserId: 'admin-1',
        page: 2,
        pageSize: 10,
      };
      prisma.user.count.mockResolvedValueOnce(25);
      prisma.user.findMany.mockResolvedValueOnce([
        rawUser({ studentProfile: { studentCode: 'SV001' } }),
      ]);

      const page = await repository.findAccounts(query);

      const where = prisma.user.count.mock.calls[0][0].where;
      expect(where).toEqual({
        role: { in: ['STUDENT'] },
        id: { not: 'admin-1' },
        OR: [
          { email: { contains: 'nguyễn', mode: 'insensitive' } },
          { fullName: { contains: 'nguyễn', mode: 'insensitive' } },
          {
            studentProfile: {
              studentCode: { contains: 'nguyễn', mode: 'insensitive' },
            },
          },
        ],
      });
      expect(prisma.user.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          skip: 10,
          take: 10,
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          include: { studentProfile: true, teacherProfile: true },
        }),
      );
      expect(page).toEqual({
        items: [
          {
            user: expect.any(UserEntity),
            profile: { kind: 'STUDENT', studentCode: 'SV001' },
          },
        ],
        total: 25,
        page: 2,
        pageSize: 10,
      });
    });

    it('findAccounts không thêm điều kiện tìm kiếm khi q rỗng', async () => {
      prisma.user.count.mockResolvedValueOnce(0);
      prisma.user.findMany.mockResolvedValueOnce([]);

      const page = await repository.findAccounts({
        kind: 'TEACHER',
        q: '   ',
        page: 1,
        pageSize: 20,
      });

      const where = prisma.user.count.mock.calls[0][0].where;
      expect(where).toEqual({ role: { in: ['TEACHER', 'ADMIN'] } });
      expect(page.items).toEqual([]);
    });

    it('updateAccount chỉ gửi các trường thay đổi', async () => {
      prisma.user.update.mockResolvedValueOnce(
        rawUser({ teacherProfile: { teacherCode: 'GV001' } }),
      );

      const record = await repository.updateAccount('u-1', 'TEACHER', {
        fullName: 'Tên Mới',
      });

      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'u-1' },
        data: { fullName: 'Tên Mới' },
        include: { studentProfile: true, teacherProfile: true },
      });
      expect(record.profile).toEqual({
        kind: 'TEACHER',
        teacherCode: 'GV001',
      });

      prisma.user.update.mockResolvedValueOnce(rawUser());
      await repository.updateAccount('u-1', 'STUDENT', {
        email: 'new@b.com',
      });
      expect(prisma.user.update.mock.calls[1][0].data).toEqual({
        email: 'new@b.com',
      });
    });

    it('updateAccount đổi P2002 thành DuplicateAccountError', async () => {
      prisma.user.update.mockRejectedValueOnce({
        code: 'P2002',
        meta: { target: ['email'] },
      });

      const error = await repository
        .updateAccount('u-1', 'STUDENT', { email: 'dup@b.com' })
        .catch((e) => e);

      expect(error).toBeInstanceOf(DuplicateAccountError);
      expect(error.field).toBe('email');
    });

    it('findAccountByUserId suy ra loại từ role, null khi không có', async () => {
      prisma.user.findUnique.mockResolvedValueOnce(
        rawUser({ studentProfile: { studentCode: 'SV001' } }),
      );
      const student = await repository.findAccountByUserId('u-1');
      expect(student?.profile).toEqual({
        kind: 'STUDENT',
        studentCode: 'SV001',
      });

      prisma.user.findUnique.mockResolvedValueOnce(
        rawUser({
          id: 'admin',
          role: UserRole.ADMIN,
          teacherProfile: null,
        }),
      );
      const admin = await repository.findAccountByUserId('admin');
      expect(admin?.profile).toEqual({ kind: 'TEACHER', teacherCode: '' });

      prisma.user.findUnique.mockResolvedValueOnce(null);
      await expect(
        repository.findAccountByUserId('missing'),
      ).resolves.toBeNull();
    });

    it('findTakenEmails trả tập email chữ thường, bỏ qua truy vấn khi rỗng', async () => {
      await expect(repository.findTakenEmails([])).resolves.toEqual(new Set());
      expect(prisma.user.findMany).not.toHaveBeenCalled();

      prisma.user.findMany.mockResolvedValueOnce([
        { email: 'A@B.com' },
        { email: 'c@d.com' },
      ]);

      const taken = await repository.findTakenEmails(['A@B.com', 'c@d.com']);

      expect(prisma.user.findMany).toHaveBeenCalledWith({
        where: { email: { in: ['A@B.com', 'c@d.com'] } },
        select: { email: true },
      });
      expect(taken).toEqual(new Set(['a@b.com', 'c@d.com']));
    });

    it('findTakenCodes tra cứu đúng bảng hồ sơ theo loại', async () => {
      await expect(repository.findTakenCodes('STUDENT', [])).resolves.toEqual(
        new Set(),
      );
      expect(prisma.studentProfile.findMany).not.toHaveBeenCalled();

      prisma.studentProfile.findMany.mockResolvedValueOnce([
        { studentCode: 'SV001' },
      ]);
      await expect(
        repository.findTakenCodes('STUDENT', ['SV001']),
      ).resolves.toEqual(new Set(['SV001']));
      expect(prisma.studentProfile.findMany).toHaveBeenCalledWith({
        where: { studentCode: { in: ['SV001'] } },
        select: { studentCode: true },
      });

      prisma.teacherProfile.findMany.mockResolvedValueOnce([
        { teacherCode: 'GV001' },
      ]);
      await expect(
        repository.findTakenCodes('TEACHER', ['GV001']),
      ).resolves.toEqual(new Set(['GV001']));
    });

    it('createAccounts không mở transaction khi danh sách rỗng', async () => {
      await repository.createAccounts([]);

      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('createAccounts tạo tất cả tài khoản trong một transaction', async () => {
      prisma.user.create
        .mockResolvedValueOnce(rawUser())
        .mockResolvedValueOnce(rawUser({ id: 'u-2' }));

      await repository.createAccounts([
        { user: newUser() as UserEntity, profile: studentProfile },
        {
          user: new UserEntity(
            'u-2',
            'gv@b.com',
            'Trần Thị B',
            UserRole.TEACHER,
          ),
          profile: teacherProfile,
        },
      ]);

      expect(prisma.user.create).toHaveBeenCalledTimes(2);
      expect(prisma.$transaction).toHaveBeenCalledWith([
        expect.any(Promise),
        expect.any(Promise),
      ]);
      expect(prisma.user.create.mock.calls[0][0].data.studentProfile).toEqual({
        create: { studentCode: 'SV001' },
      });
      expect(prisma.user.create.mock.calls[1][0].data.teacherProfile).toEqual({
        create: { teacherCode: 'GV001' },
      });
    });

    it('createAccounts đổi P2002 (dựa trên loại của mục đầu) thành lỗi miền', async () => {
      prisma.$transaction.mockRejectedValueOnce({
        code: 'P2002',
        meta: { target: ['teacher_code'] },
      });

      const error = await repository
        .createAccounts([
          { user: newUser() as UserEntity, profile: teacherProfile },
        ])
        .catch((e) => e);

      expect(error).toBeInstanceOf(DuplicateAccountError);
      expect(error.field).toBe('teacherCode');
    });

    it('setActiveAtomically từ chối khi actor không phải Admin đang hoạt động', async () => {
      prisma.user.findUnique.mockResolvedValue(null);

      await expect(
        repository.setActiveAtomically('actor', 'target', false),
      ).resolves.toBe('FORBIDDEN');

      prisma.user.findUnique.mockImplementation(async ({ where }: any) =>
        where.id === 'actor'
          ? { role: UserRole.TEACHER, isActive: true }
          : { role: UserRole.TEACHER, isActive: true },
      );
      await expect(
        repository.setActiveAtomically('actor', 'target', false),
      ).resolves.toBe('FORBIDDEN');
    });

    it('setActiveAtomically từ chối khi actor đã bị khóa', async () => {
      prisma.user.findUnique.mockResolvedValue({
        role: UserRole.ADMIN,
        isActive: false,
      });

      await expect(
        repository.setActiveAtomically('actor', 'target', false),
      ).resolves.toBe('FORBIDDEN');
    });

    it('setActiveAtomically trả NOT_FOUND khi không có tài khoản đích', async () => {
      prisma.user.findUnique.mockImplementation(async ({ where }: any) =>
        where.id === 'actor' ? { role: UserRole.ADMIN, isActive: true } : null,
      );

      await expect(
        repository.setActiveAtomically('actor', 'target', false),
      ).resolves.toBe('NOT_FOUND');
    });

    it('setActiveAtomically cấm tự khóa mình hoặc khóa Admin khác', async () => {
      prisma.user.findUnique.mockImplementation(async ({ where }: any) =>
        where.id === 'actor'
          ? { role: UserRole.ADMIN, isActive: true }
          : { role: UserRole.ADMIN, isActive: true },
      );

      await expect(
        repository.setActiveAtomically('actor', 'actor', false),
      ).resolves.toBe('FORBIDDEN');
      await expect(
        repository.setActiveAtomically('actor', 'other-admin', false),
      ).resolves.toBe('FORBIDDEN');
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('setActiveAtomically trả UNCHANGED khi trạng thái đã đúng', async () => {
      prisma.user.findUnique.mockImplementation(async ({ where }: any) =>
        where.id === 'actor'
          ? { role: UserRole.ADMIN, isActive: true }
          : { role: UserRole.TEACHER, isActive: false },
      );

      await expect(
        repository.setActiveAtomically('actor', 'target', false),
      ).resolves.toBe('UNCHANGED');
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('setActiveAtomically khóa tài khoản và trả UPDATED', async () => {
      prisma.user.findUnique.mockImplementation(async ({ where }: any) =>
        where.id === 'actor'
          ? { role: UserRole.ADMIN, isActive: true }
          : { role: UserRole.TEACHER, isActive: true },
      );
      prisma.user.update.mockResolvedValueOnce(rawUser());

      await expect(
        repository.setActiveAtomically('actor', 'target', false),
      ).resolves.toBe('UPDATED');

      expect(prisma.$executeRaw).toHaveBeenCalled();
      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'target' },
        data: { isActive: false },
      });
    });

    it('changeRoleAtomically từ chối actor không phải Admin', async () => {
      prisma.user.findUnique.mockResolvedValue({
        role: UserRole.TEACHER,
        isActive: true,
      });

      await expect(
        repository.changeRoleAtomically('actor', 'target', UserRole.TEACHER),
      ).resolves.toBe('FORBIDDEN');
    });

    it('changeRoleAtomically trả NOT_FOUND khi thiếu tài khoản đích', async () => {
      prisma.user.findUnique.mockImplementation(async ({ where }: any) =>
        where.id === 'actor' ? { role: UserRole.ADMIN, isActive: true } : null,
      );

      await expect(
        repository.changeRoleAtomically('actor', 'target', UserRole.TEACHER),
      ).resolves.toBe('NOT_FOUND');
    });

    it('changeRoleAtomically chỉ cho đổi giữa TEACHER và ADMIN', async () => {
      prisma.user.findUnique.mockImplementation(async ({ where }: any) =>
        where.id === 'actor'
          ? { role: UserRole.ADMIN, isActive: true }
          : { role: UserRole.STUDENT },
      );

      await expect(
        repository.changeRoleAtomically('actor', 'target', UserRole.TEACHER),
      ).resolves.toBe('INVALID_TARGET');
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('changeRoleAtomically cấm Admin tự hạ quyền', async () => {
      prisma.user.findUnique.mockImplementation(async ({ where }: any) =>
        where.id === 'actor'
          ? { role: UserRole.ADMIN, isActive: true }
          : { role: UserRole.ADMIN },
      );

      await expect(
        repository.changeRoleAtomically('actor', 'actor', UserRole.TEACHER),
      ).resolves.toBe('FORBIDDEN');
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('changeRoleAtomically trả UNCHANGED khi vai trò không đổi', async () => {
      prisma.user.findUnique.mockImplementation(async ({ where }: any) =>
        where.id === 'actor'
          ? { role: UserRole.ADMIN, isActive: true }
          : { role: UserRole.TEACHER },
      );

      await expect(
        repository.changeRoleAtomically('actor', 'target', UserRole.TEACHER),
      ).resolves.toBe('UNCHANGED');
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('changeRoleAtomically nâng giảng viên thành Admin và trả UPDATED', async () => {
      prisma.user.findUnique.mockImplementation(async ({ where }: any) =>
        where.id === 'actor'
          ? { role: UserRole.ADMIN, isActive: true }
          : { role: UserRole.TEACHER },
      );
      prisma.user.update.mockResolvedValueOnce(
        rawUser({ role: UserRole.ADMIN }),
      );

      await expect(
        repository.changeRoleAtomically('actor', 'target', UserRole.ADMIN),
      ).resolves.toBe('UPDATED');

      expect(prisma.$executeRaw).toHaveBeenCalled();
      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'target' },
        data: { role: UserRole.ADMIN },
      });
    });
  });
});
