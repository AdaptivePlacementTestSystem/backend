import {
  ExecutionContext,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { readFileSync } from 'fs';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UserRole } from '../../../auth/domain/enums/user-role.enum';
import { EduzApiKeyGuard } from './eduz-api-key.guard';

describe('EduzApiKeyGuard', () => {
  let originalEnvKey: string | undefined;

  const createContext = (
    headers: Record<string, unknown> = {},
  ): { context: ExecutionContext; request: Record<string, any> } => {
    const request: Record<string, any> = { headers };
    const context = {
      switchToHttp: () => ({
        getRequest: () => request,
      }),
    } as unknown as ExecutionContext;
    return { context, request };
  };

  const createConfigService = (value?: string): ConfigService =>
    ({
      get: vi.fn().mockReturnValue(value),
    }) as unknown as ConfigService;

  beforeEach(() => {
    originalEnvKey = process.env.EDUZ_API_KEY;
    delete process.env.EDUZ_API_KEY;
  });

  afterEach(() => {
    if (originalEnvKey === undefined) {
      delete process.env.EDUZ_API_KEY;
    } else {
      process.env.EDUZ_API_KEY = originalEnvKey;
    }
  });

  it('throws ServiceUnavailableException when EDUZ_API_KEY is missing, even if old fallback secret is sent', () => {
    const guard = new EduzApiKeyGuard(createConfigService(undefined));
    const { context } = createContext({
      'x-eduz-api-key': 'eduz-secret-key-change-in-prod',
    });

    expect(() => guard.canActivate(context)).toThrow(
      ServiceUnavailableException,
    );
  });

  it('throws ServiceUnavailableException when EDUZ_API_KEY is whitespace only', () => {
    process.env.EDUZ_API_KEY = '   ';
    const guard = new EduzApiKeyGuard(createConfigService('   '));
    const { context } = createContext({
      'x-eduz-api-key': '   ',
    });

    expect(() => guard.canActivate(context)).toThrow(
      ServiceUnavailableException,
    );
  });

  it('throws UnauthorizedException when key is configured but header is missing', () => {
    const guard = new EduzApiKeyGuard(
      createConfigService('valid-eduz-secret-key'),
    );
    const { context } = createContext({});

    expect(() => guard.canActivate(context)).toThrow(UnauthorizedException);
  });

  it('throws UnauthorizedException when key is configured and header has wrong key (same or different length)', () => {
    const guard = new EduzApiKeyGuard(
      createConfigService('valid-eduz-secret-key'),
    );

    const sameLength = createContext({
      'x-eduz-api-key': 'wrong-eduz-secret-key',
    });
    expect(() => guard.canActivate(sameLength.context)).toThrow(
      UnauthorizedException,
    );

    const differentLength = createContext({
      'x-eduz-api-key': 'short',
    });
    expect(() => guard.canActivate(differentLength.context)).toThrow(
      UnauthorizedException,
    );
  });

  it('returns true and sets request.user with EDUZ_SERVICE role when header matches configured key', () => {
    const guard = new EduzApiKeyGuard(
      createConfigService('valid-eduz-secret-key'),
    );
    const { context, request } = createContext({
      'x-eduz-api-key': 'valid-eduz-secret-key',
    });

    expect(guard.canActivate(context)).toBe(true);
    expect(request.user).toEqual({
      sub: 'eduz-service-system',
      role: UserRole.EDUZ_SERVICE,
    });
  });

  it('does not contain hardcoded fallback secret in source file', () => {
    const guardSource = readFileSync(
      join(__dirname, 'eduz-api-key.guard.ts'),
      'utf8',
    );
    expect(guardSource).not.toContain('eduz-secret-key-change-in-prod');
  });
});
