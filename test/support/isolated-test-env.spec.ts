import { describe, expect, it } from 'vitest';
import {
  isSafeIsolatedPostgresUrl,
  resolveIsolatedRedisHost,
  resolveIsolatedRedisPort,
} from './isolated-test-env';

describe('isSafeIsolatedPostgresUrl', () => {
  it('accepts the shared CI test database on localhost', () => {
    expect(
      isSafeIsolatedPostgresUrl(
        'postgresql://postgres:postgres@localhost:5432/apt_admin_test',
      ),
    ).toBe(true);
  });

  it('accepts an isolated per-run database on loopback', () => {
    expect(
      isSafeIsolatedPostgresUrl(
        'postgresql://postgres:postgres@127.0.0.1:63655/apt_ai_review_deadbeef?schema=public',
      ),
    ).toBe(true);
  });

  it('accepts the postgres:// alias', () => {
    expect(
      isSafeIsolatedPostgresUrl(
        'postgres://postgres:postgres@127.0.0.1:5432/apt_admin_test',
      ),
    ).toBe(true);
  });

  it('rejects the staging database name', () => {
    expect(
      isSafeIsolatedPostgresUrl(
        'postgresql://postgres:postgres@localhost:5432/placement_test_db',
      ),
    ).toBe(false);
  });

  it('rejects remote hosts', () => {
    expect(
      isSafeIsolatedPostgresUrl(
        'postgresql://postgres:postgres@db.example.com:5432/apt_admin_test',
      ),
    ).toBe(false);
  });

  it('rejects non-postgres protocols', () => {
    expect(
      isSafeIsolatedPostgresUrl(
        'mysql://postgres:postgres@localhost:3306/apt_admin_test',
      ),
    ).toBe(false);
  });

  it('rejects malformed or missing URLs', () => {
    expect(isSafeIsolatedPostgresUrl(undefined)).toBe(false);
    expect(isSafeIsolatedPostgresUrl('')).toBe(false);
    expect(isSafeIsolatedPostgresUrl('not a postgres url')).toBe(false);
  });

  it('rejects isolated-looking database names with the wrong suffix', () => {
    expect(
      isSafeIsolatedPostgresUrl(
        'postgresql://postgres:postgres@127.0.0.1:5432/apt_ai_review_deadbee',
      ),
    ).toBe(false);
    expect(
      isSafeIsolatedPostgresUrl(
        'postgresql://postgres:postgres@127.0.0.1:5432/apt_ai_review_DEADBEEF',
      ),
    ).toBe(false);
  });

  it('rejects URLs that redirect the host through query parameters', () => {
    expect(
      isSafeIsolatedPostgresUrl(
        'postgresql://postgres:postgres@localhost:5432/apt_admin_test?host=evil.example',
      ),
    ).toBe(false);
    expect(
      isSafeIsolatedPostgresUrl(
        'postgresql://postgres:postgres@127.0.0.1:5432/apt_admin_test?hostaddr=1.2.3.4',
      ),
    ).toBe(false);
    expect(
      isSafeIsolatedPostgresUrl(
        'postgresql://postgres:postgres@localhost:5432/apt_admin_test?HOST=evil.example',
      ),
    ).toBe(false);
    expect(
      isSafeIsolatedPostgresUrl(
        'postgresql://postgres:postgres@127.0.0.1:63655/apt_ai_review_deadbeef?schema=public',
      ),
    ).toBe(true);
  });
});

describe('resolveIsolatedRedisPort', () => {
  it('accepts the CI and isolated Redis ports', () => {
    expect(resolveIsolatedRedisPort('6379')).toBe(6379);
    expect(resolveIsolatedRedisPort('63657')).toBe(63657);
  });

  it('rejects anything that is not an isolated test port', () => {
    expect(resolveIsolatedRedisPort(undefined)).toBeNull();
    expect(resolveIsolatedRedisPort('')).toBeNull();
    expect(resolveIsolatedRedisPort('63655')).toBeNull();
    expect(resolveIsolatedRedisPort('5432')).toBeNull();
    expect(resolveIsolatedRedisPort('not-a-port')).toBeNull();
  });
});

describe('resolveIsolatedRedisHost', () => {
  it('keeps loopback hosts', () => {
    expect(resolveIsolatedRedisHost('127.0.0.1')).toBe('127.0.0.1');
    expect(resolveIsolatedRedisHost('localhost')).toBe('localhost');
  });

  it('falls back to loopback for remote or missing hosts', () => {
    expect(resolveIsolatedRedisHost('redis.example.com')).toBe('127.0.0.1');
    expect(resolveIsolatedRedisHost(undefined)).toBe('127.0.0.1');
  });
});
