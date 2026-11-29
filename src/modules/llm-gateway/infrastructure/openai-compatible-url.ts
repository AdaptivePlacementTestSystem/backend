export const GEMINI_OPENAI_BASE_URL =
  'https://generativelanguage.googleapis.com/v1beta/openai';

/** LiteLLM uses /v1; Gemini's OpenAI-compatible base already includes its version. */
export function openAiCompatibleUrl(
  baseUrl: string,
  endpoint: 'chat/completions' | 'embeddings',
): string {
  const base = baseUrl.replace(/\/+$/, '');
  const url = new URL(base);
  if (
    !['https:', 'http:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new Error('LLM_URL_INVALID');
  const isGeminiCompatibility =
    url.origin === 'https://generativelanguage.googleapis.com' &&
    url.pathname === '/v1beta/openai';
  return `${base}${isGeminiCompatibility ? '' : '/v1'}/${endpoint}`;
}

export function resolveGatewayKey(
  baseUrl: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const explicit = env.LITELLM_API_KEY?.trim();
  if (explicit) return explicit;
  try {
    const url = new URL(baseUrl ?? '');
    if (
      url.origin === 'https://generativelanguage.googleapis.com' &&
      url.pathname.replace(/\/+$/, '') === '/v1beta/openai' &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
    )
      return env.GEMINI_API_KEY?.trim() || undefined;
  } catch {
    /* invalid configuration is handled by the caller */
  }
  return undefined;
}

/**
 * Resolve LiteLLM/Gemini OpenAI-compatible gateway config.
 * Khi triển khai chỉ cấu hình GEMINI_API_KEY (+ GEMINI_MODEL), tự động fallback
 * sang endpoint OpenAI-compatible của Gemini để không cần khai báo trùng LITELLM_*.
 */
export function resolveGatewayConfig(env: {
  LITELLM_BASE_URL?: string;
  LITELLM_MODEL?: string;
  LITELLM_API_KEY?: string;
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
}): { baseUrl?: string; model?: string; apiKey?: string } {
  const hasGeminiKey = Boolean(env.GEMINI_API_KEY?.trim());
  const baseUrl =
    env.LITELLM_BASE_URL?.trim() ||
    (hasGeminiKey ? GEMINI_OPENAI_BASE_URL : undefined);
  const model =
    env.LITELLM_MODEL?.trim() ||
    (hasGeminiKey ? env.GEMINI_MODEL?.trim() || 'gemini-2.0-flash' : undefined);
  const apiKey = resolveGatewayKey(baseUrl, env);
  return { baseUrl, model, apiKey };
}
