import { vi } from 'vitest';

/**
 * Pins every provider credential the generation/check workers read (G5) so a
 * developer shell exporting real values cannot take precedence over the fakes
 * stubbed by the test. `vi.unstubAllEnvs()` in `afterEach` restores the
 * original environment once the test finishes.
 */
export function stubAiProviderEnv(): void {
  vi.stubEnv('LITELLM_BASE_URL', 'https://example.invalid');
  vi.stubEnv('LITELLM_API_KEY', 'fake');
  vi.stubEnv('LITELLM_MODEL', 'fake');
  vi.stubEnv('AI_CHECK_BASE_URL', '');
  vi.stubEnv('AI_CHECK_API_KEY', '');
  vi.stubEnv('AI_CHECK_MODEL', '');
  vi.stubEnv('GROQ_API_KEY', '');
}
