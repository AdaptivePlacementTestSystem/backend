import 'reflect-metadata';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';
import { AiExplainerModule } from './ai-explainer.module';

describe('AiExplainerModule (P0-2)', () => {
  it('compiles without providers (GeminiFlashProvider removed after Q5)', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
        AiExplainerModule,
      ],
    }).compile();

    const providers =
      (Reflect.getMetadata('providers', AiExplainerModule) as
        unknown[] | undefined) ?? [];
    expect(providers).toEqual([]);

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
