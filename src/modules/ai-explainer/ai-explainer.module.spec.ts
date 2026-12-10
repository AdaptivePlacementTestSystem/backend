import 'reflect-metadata';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';
import { AiExplainerModule } from './ai-explainer.module';
import { GeminiFlashProvider } from './infrastructure/providers/gemini-flash.provider';

describe('AiExplainerModule (P0-2)', () => {
  it('compiles and still exports GeminiFlashProvider for ItemBankModule', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
        AiExplainerModule,
      ],
    }).compile();

    const provider = moduleRef.get(GeminiFlashProvider);
    expect(provider).toBeInstanceOf(GeminiFlashProvider);

    await moduleRef.close();
  });

  it('registers no HTTP controllers on AiExplainerModule', () => {
    const controllers =
      (Reflect.getMetadata('controllers', AiExplainerModule) as
        unknown[] | undefined) ?? [];
    expect(controllers).toEqual([]);
  });

  it('removes /explanations/items/{itemId} from OpenAPI spec and inventory', () => {
    const backendRoot = join(__dirname, '..', '..', '..');
    const openApiRaw = readFileSync(join(backendRoot, 'openapi.json'), 'utf8');
    const openApi = JSON.parse(openApiRaw) as {
      paths: Record<string, unknown>;
    };
    expect(
      openApi.paths['/api/v1/explanations/items/{itemId}'],
    ).toBeUndefined();

    const inventoryRaw = readFileSync(
      join(backendRoot, 'openapi-inventory.json'),
      'utf8',
    );
    const inventory = JSON.parse(inventoryRaw) as Array<{ path: string }>;
    expect(
      inventory.some((entry) => entry.path.includes('/explanations/')),
    ).toBe(false);
  });
});
