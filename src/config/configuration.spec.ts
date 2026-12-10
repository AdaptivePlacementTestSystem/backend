import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { configuration } from './configuration';
import { validationSchema } from './validation.schema';

const ENV_KEYS = ['EDUZ_ITEM_BANK_VERSION', 'ITEM_BANK_VERSION'] as const;

describe('configuration.eduz.itemBankVersion (SRS VII, Q-05c)', () => {
  const original: Partial<
    Record<(typeof ENV_KEYS)[number], string | undefined>
  > = {};

  beforeEach(() => {
    for (const key of ENV_KEYS) {
      original[key] = process.env[key];
      delete process.env[key];
    }
  });

  afterEach(() => {
    for (const key of ENV_KEYS) {
      if (original[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = original[key];
      }
    }
  });

  it('EDUZ_ITEM_BANK_VERSION có hiệu lực khi ITEM_BANK_VERSION không được đặt', () => {
    process.env.EDUZ_ITEM_BANK_VERSION = '2.0.0';

    expect(configuration().eduz.itemBankVersion).toBe('2.0.0');
  });

  it('ITEM_BANK_VERSION (tên cũ) vẫn được hỗ trợ khi thiếu biến EDUZ_', () => {
    process.env.ITEM_BANK_VERSION = '1.2.3';

    expect(configuration().eduz.itemBankVersion).toBe('1.2.3');
  });

  it('EDUZ_ITEM_BANK_VERSION được ưu tiên khi cả hai biến cùng có mặt', () => {
    process.env.EDUZ_ITEM_BANK_VERSION = '2.0.0';
    process.env.ITEM_BANK_VERSION = '1.2.3';

    expect(configuration().eduz.itemBankVersion).toBe('2.0.0');
  });

  it("fallback '1.0.0' khi không có biến môi trường nào", () => {
    expect(configuration().eduz.itemBankVersion).toBe('1.0.0');
  });

  it('Joi không tự điền ITEM_BANK_VERSION vào process.env (không đè EDUZ_ITEM_BANK_VERSION)', () => {
    process.env.EDUZ_ITEM_BANK_VERSION = '2.0.0';

    const { value } = validationSchema.validate(
      {
        DATABASE_URL: 'postgresql://localhost/db',
        JWT_SECRET: 'a'.repeat(32),
      },
      { allowUnknown: true },
    );

    // Mô phỏng `ConfigModule.assignVariablesToProcess` của NestJS: gán kết quả
    // validate trở lại process.env trước khi `configuration()` chạy.
    Object.assign(process.env, value);

    expect(process.env.ITEM_BANK_VERSION).toBeUndefined();
    expect(configuration().eduz.itemBankVersion).toBe('2.0.0');
  });
});
