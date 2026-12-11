import { ConfigService } from '@nestjs/config';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Skill } from '../../../item-bank/domain/enums/skill.enum';

const store = new Map<string, string>();
let shouldThrowOnGet = false;
let shouldThrowOnSet = false;
let shouldThrowOnDel = false;
let shouldFailConnect = false;

vi.mock('ioredis', () => {
  class MockRedis {
    on = vi.fn();
    connect = vi.fn(() =>
      shouldFailConnect
        ? Promise.reject(new Error('connect ECONNREFUSED'))
        : Promise.resolve(),
    );
    quit = vi.fn(() => Promise.resolve('OK'));
    get = vi.fn((key: string) =>
      shouldThrowOnGet
        ? Promise.reject(new Error('redis down'))
        : Promise.resolve(store.get(key) ?? null),
    );
    set = vi.fn((key: string, val: string, ...args: unknown[]) => {
      if (shouldThrowOnSet)
        return Promise.reject(new Error('redis write fail'));
      if (args.includes('NX') && store.has(key)) return Promise.resolve(null);
      store.set(key, val);
      return Promise.resolve('OK');
    });
    eval = vi.fn((_script: string, _n: number, key: string, token: string) => {
      if (store.get(key) === token) {
        store.delete(key);
        return Promise.resolve(1);
      }
      return Promise.resolve(0);
    });
    del = vi.fn((key: string) => {
      if (shouldThrowOnDel) return Promise.reject(new Error('redis del fail'));
      store.delete(key);
      return Promise.resolve(1);
    });
  }
  return { default: MockRedis };
});

import {
  RedisSessionCacheService,
  SessionCacheState,
} from './redis-session-cache.service';

describe('RedisSessionCacheService', () => {
  let service: RedisSessionCacheService;
  let configService: ConfigService;

  beforeEach(() => {
    store.clear();
    shouldThrowOnGet = false;
    shouldThrowOnSet = false;
    shouldThrowOnDel = false;
    shouldFailConnect = false;

    configService = {
      get: vi.fn((key: string) => {
        if (key === 'redis.ttlSeconds') return 3600;
        if (key === 'redis.host') return '127.0.0.1';
        if (key === 'redis.port') return 6379;
        return undefined;
      }),
    } as unknown as ConfigService;

    service = new RedisSessionCacheService(configService);
    service.onModuleInit();
  });

  it('lưu, đọc và xóa SessionCacheState chính xác', async () => {
    const state: SessionCacheState = {
      state: 'WAITING_FOR_ANSWER',
      currentItemId: 'item-1',
      theta: 0.25,
      se: 0.55,
      lastSkillPicked: Skill.VOCABULARY,
      itemsAdministered: ['item-0'],
      lastUpdated: '2026-12-09T12:00:00.000Z',
    };

    expect(await service.getState('sess-1')).toBeNull();
    await service.setState('sess-1', state);
    expect(await service.getState('sess-1')).toEqual(state);

    await service.deleteState('sess-1');
    expect(await service.getState('sess-1')).toBeNull();
  });

  it('trả về null và không throw khi Redis gặp lỗi hoặc mất kết nối', async () => {
    shouldFailConnect = true;
    const fallbackService = new RedisSessionCacheService({
      get: vi.fn().mockReturnValue(undefined),
    } as unknown as ConfigService);
    fallbackService.onModuleInit();

    shouldThrowOnGet = true;
    shouldThrowOnSet = true;
    shouldThrowOnDel = true;

    await expect(service.getState('sess-err')).resolves.toBeNull();
    await expect(
      service.setState('sess-err', {
        state: 'READY_FOR_NEXT',
        currentItemId: null,
        theta: -0.5,
        se: 1.0,
        lastSkillPicked: null,
        itemsAdministered: [],
        lastUpdated: new Date().toISOString(),
      }),
    ).resolves.toBeUndefined();
    await expect(service.deleteState('sess-err')).resolves.toBeUndefined();

    await expect(service.onModuleDestroy()).resolves.toBeUndefined();
    await expect(fallbackService.onModuleDestroy()).resolves.toBeUndefined();
  });

  describe('khóa chọn câu tiếp theo (P1, SRS 15.5)', () => {
    it('chỉ một bên giành được khóa; nhả đúng token mới mở khóa', async () => {
      const [a, b] = await Promise.all([
        service.acquireNextItemLock('sess-l', 5000),
        service.acquireNextItemLock('sess-l', 5000),
      ]);
      expect([a, b].filter(Boolean)).toHaveLength(1);
      const token = (a ?? b)!;

      await service.releaseNextItemLock('sess-l', 'token-khac');
      expect(await service.acquireNextItemLock('sess-l', 5000)).toBeNull();

      await service.releaseNextItemLock('sess-l', token);
      expect(await service.acquireNextItemLock('sess-l', 5000)).toEqual(
        expect.any(String),
      );
    });

    it('Redis lỗi ⇒ dùng khóa trong tiến trình, vẫn chặn trùng', async () => {
      shouldThrowOnSet = true;
      const first = await service.acquireNextItemLock('sess-m', 5000);
      expect(first).toEqual(expect.any(String));
      expect(await service.acquireNextItemLock('sess-m', 5000)).toBeNull();
      await service.releaseNextItemLock('sess-m', first!);
      expect(await service.acquireNextItemLock('sess-m', 5000)).toEqual(
        expect.any(String),
      );
    });
  });
});
