export const GEMINI_OPENAI_BASE_URL =
  'https://generativelanguage.googleapis.com/v1beta/openai';
export const GROQ_OPENAI_BASE_URL = 'https://api.groq.com/openai';
export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
export const DEFAULT_GROQ_MODEL = 'openai/gpt-oss-20b';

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
    (hasGeminiKey
      ? env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL
      : undefined);
  const apiKey = resolveGatewayKey(baseUrl, env);
  return { baseUrl, model, apiKey };
}

/**
 * Resolve LLM gateway cho kiểm tra độc lập G5 (C1/C2 đầu vào và C3 trước import).
 * Ưu tiên cấu hình riêng (AI_CHECK_* hoặc GROQ_API_KEY để chấm chéo đa mô hình);
 * không có thì chỉ dùng LiteLLM khi cấu hình tường minh; còn lại trả rỗng (caller trả 503, fail-closed).
 */
export function resolveCheckGatewayConfig(env: {
  AI_CHECK_BASE_URL?: string;
  AI_CHECK_MODEL?: string;
  AI_CHECK_API_KEY?: string;
  GROQ_API_KEY?: string;
  GROQ_MODEL?: string;
  LITELLM_BASE_URL?: string;
  LITELLM_MODEL?: string;
  LITELLM_API_KEY?: string;
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
}): { baseUrl?: string; model?: string; apiKey?: string } {
  const checkBaseUrl = env.AI_CHECK_BASE_URL?.trim();
  const checkModel = env.AI_CHECK_MODEL?.trim();
  const checkApiKey = env.AI_CHECK_API_KEY?.trim();
  if (checkBaseUrl || checkModel || checkApiKey) {
    const baseUrl = checkBaseUrl || GROQ_OPENAI_BASE_URL;
    const model = checkModel || env.GROQ_MODEL?.trim() || DEFAULT_GROQ_MODEL;
    const apiKey =
      checkApiKey ||
      (baseUrl.replace(/\/+$/, '') === GROQ_OPENAI_BASE_URL
        ? env.GROQ_API_KEY?.trim() || undefined
        : undefined);
    return { baseUrl, model, apiKey };
  }
  const groqKey = env.GROQ_API_KEY?.trim();
  if (groqKey) {
    return {
      baseUrl: GROQ_OPENAI_BASE_URL,
      model: env.GROQ_MODEL?.trim() || DEFAULT_GROQ_MODEL,
      apiKey: groqKey,
    };
  }
  // D-03 (fail-closed): KHÔNG fallback sang Gemini cho G5 để giữ tính độc lập với model sinh câu.
  // Chỉ dùng gateway LiteLLM khi được cấu hình tường minh (LITELLM_BASE_URL).
  if (env.LITELLM_BASE_URL?.trim())
    return resolveGatewayConfig({
      LITELLM_BASE_URL: env.LITELLM_BASE_URL,
      LITELLM_MODEL: env.LITELLM_MODEL,
      LITELLM_API_KEY: env.LITELLM_API_KEY,
    });
  return {};
}

/** Bóc tách khối markdown code fence (```json ... ```) nếu mô hình LLM bọc JSON trong markdown. */
export function stripJsonFences(raw: string): string {
  const trimmed = raw.trim();
  const fullMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fullMatch) return fullMatch[1].trim();
  const inlineMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  return inlineMatch ? inlineMatch[1].trim() : trimmed;
}
