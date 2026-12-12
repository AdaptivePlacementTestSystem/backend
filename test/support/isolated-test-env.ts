const LOCAL_HOSTNAMES = new Set(['127.0.0.1', 'localhost']);
const POSTGRES_PROTOCOLS = new Set(['postgres:', 'postgresql:']);
const ALLOWED_REDIS_PORTS = new Set([6379, 63657]);
const DEFAULT_REDIS_HOST = '127.0.0.1';
const HOST_OVERRIDE_PARAMS = new Set(['host', 'hostaddr']);

/** libpq honours `?host=`/`?hostaddr=`, which can redirect a loopback URL. */
function hasHostOverride(parsed: URL): boolean {
  for (const key of parsed.searchParams.keys()) {
    if (HOST_OVERRIDE_PARAMS.has(key.trim().toLowerCase())) return true;
  }
  return false;
}

/**
 * Accepts only disposable local PostgreSQL databases used by the E2E suite:
 * - the shared CI/local test database `apt_admin_test`
 * - a per-run isolated database named `apt_ai_review_<8 hex chars>`
 *
 * Remote hosts and the staging/production database are always rejected.
 */
export function isSafeIsolatedPostgresUrl(url: string | undefined): boolean {
  if (!url) return false;

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }

  if (hasHostOverride(parsed)) return false;

  const isLocalHost = LOCAL_HOSTNAMES.has(parsed.hostname);
  const isAllowedDatabase =
    parsed.pathname === '/apt_admin_test' ||
    /^\/apt_ai_review_[0-9a-f]{8}$/.test(parsed.pathname);

  return (
    POSTGRES_PROTOCOLS.has(parsed.protocol) && isLocalHost && isAllowedDatabase
  );
}

/** Redis is only touched when it is the shared CI port or the isolated test port. */
export function resolveIsolatedRedisPort(
  rawPort: string | undefined,
): number | null {
  if (rawPort === undefined || rawPort.trim() === '') return null;
  const port = Number(rawPort.trim());
  return ALLOWED_REDIS_PORTS.has(port) ? port : null;
}

/** Keeps Redis on loopback even when the environment is misconfigured. */
export function resolveIsolatedRedisHost(rawHost?: string): string {
  return rawHost === '127.0.0.1' || rawHost === 'localhost'
    ? rawHost
    : DEFAULT_REDIS_HOST;
}
