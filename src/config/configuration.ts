/**
 * Đọc tất cả biến môi trường vào 1 object typed.
 * KHÔNG hardcode bất kỳ tham số CAT nào tại đây — mọi giá trị đọc từ .env.
 * SRS CLAUDE.md: "không hardcode giá trị có khả năng đổi"
 */
export const configuration = () => ({
  port: parseInt(process.env.PORT ?? '3001', 10),
  nodeEnv: process.env.NODE_ENV ?? 'development',
  apiPrefix: process.env.API_PREFIX ?? 'api/v1',
  corsOrigins: process.env.CORS_ORIGINS
    ? process.env.CORS_ORIGINS.split(',').map((s) => s.trim())
    : ['http://localhost:3000'],
  frontendUrl: (
    process.env.FRONTEND_URL ??
    (process.env.CORS_ORIGINS
      ? process.env.CORS_ORIGINS.split(',')[0].trim()
      : 'http://localhost:3000')
  ).replace(/\/+$/, ''),
  reviewEnabled: process.env.REVIEW_ENABLED !== 'false',

  database: {
    url: process.env.DATABASE_URL,
  },

  redis: {
    host: process.env.REDIS_HOST ?? 'localhost',
    port: parseInt(process.env.REDIS_PORT ?? '6379', 10),
    ttlSeconds: parseInt(process.env.REDIS_TTL_SECONDS ?? '7200', 10),
  },

  // Rate-limit đăng nhập / quên mật khẩu (DECISIONS_LOG #134, D3)
  rateLimit: {
    loginLimit: parseInt(process.env.RATE_LIMIT_LOGIN_LIMIT ?? '5', 10),
    loginTtlSeconds: parseInt(
      process.env.RATE_LIMIT_LOGIN_TTL_SECONDS ?? '60',
      10,
    ),
    forgotLimit: parseInt(process.env.RATE_LIMIT_FORGOT_LIMIT ?? '3', 10),
    forgotTtlSeconds: parseInt(
      process.env.RATE_LIMIT_FORGOT_TTL_SECONDS ?? '3600',
      10,
    ),
    resetLimit: parseInt(process.env.RATE_LIMIT_RESET_LIMIT ?? '20', 10),
    resetTtlSeconds: parseInt(
      process.env.RATE_LIMIT_RESET_TTL_SECONDS ?? '60',
      10,
    ),
    // Chỉ đếm đăng nhập thất bại theo IP (không chặn nhầm phòng thi dùng chung IP)
    loginIpFailureLimit: parseInt(
      process.env.RATE_LIMIT_LOGIN_IP_FAILURE_LIMIT ?? '100',
      10,
    ),
    loginIpFailureTtlSeconds: parseInt(
      process.env.RATE_LIMIT_LOGIN_IP_FAILURE_TTL_SECONDS ?? '600',
      10,
    ),
  },

  // Số tầng reverse proxy tin cậy để lấy đúng IP client (0 = không tin proxy)
  trustProxyHops: parseInt(process.env.TRUST_PROXY_HOPS ?? '1', 10),

  jwt: {
    secret: process.env.JWT_SECRET,
    expiresIn: process.env.JWT_EXPIRES_IN ?? '1h',
  },

  /**
   * Tham số CAT Engine — SRS Mục 4.2–4.5, CLAUDE.md
   * Các giá trị này sẽ được cập nhật sau khi có calibration data thật (Tuần 9-10)
   */
  cat: {
    thetaInit: parseFloat(process.env.CAT_THETA_INIT ?? '-0.5'), // θ₀ — chỉ ảnh hưởng câu đầu tiên
    priorMean: parseFloat(process.env.CAT_PRIOR_MEAN ?? '0.0'), // Prior N(μ,σ²) cho EAP
    priorVariance: parseFloat(process.env.CAT_PRIOR_VARIANCE ?? '1.0'),
    quadraturePoints: 41, // D-05: bất biến, xem shared/constants/eap-grid.ts (không đọc env)
    maxItems: parseInt(process.env.CAT_MAX_ITEMS ?? '25', 10),
    seThreshold: parseFloat(process.env.CAT_SE_THRESHOLD ?? '0.45'), // điều kiện dừng SE < 0.45 (DC-46)
    // Ngưỡng trên cho CEFRConfidence.MEDIUM (0.45 <= SE < 0.60; SE >= 0.60 -> LOW)
    seMediumThreshold: parseFloat(
      process.env.CAT_SE_MEDIUM_THRESHOLD ?? '0.60',
    ),
    // Outlier Early Stop (ngưỡng năng lực θ sau >= 8 câu, SRS Mục 4.5)
    outlierThetaMin: parseFloat(
      process.env.CAT_OUTLIER_THETA_MIN ??
        process.env.CAT_BOUNDARY_BMIN ??
        '-2.5',
    ),
    outlierThetaMax: parseFloat(
      process.env.CAT_OUTLIER_THETA_MAX ??
        process.env.CAT_BOUNDARY_BMAX ??
        '1.5',
    ),
    outlierMinItems: parseInt(
      process.env.CAT_OUTLIER_MIN_ITEMS ??
        process.env.CAT_BOUNDARY_MIN_ITEMS ??
        '8',
      10,
    ),
    // Ngưỡng hội tụ ΔSE cho Outlier Early Stop (ΔSE < 0.01 trong 3 câu liên tiếp, SRS Mục 4.5 & DC-46)
    outlierSeDelta: parseFloat(process.env.CAT_OUTLIER_SE_DELTA ?? '0.01'),
    // Giữ tương thích ngược với cấu hình cũ
    boundaryBMin: parseFloat(
      process.env.CAT_OUTLIER_THETA_MIN ??
        process.env.CAT_BOUNDARY_BMIN ??
        '-2.5',
    ),
    boundaryBMax: parseFloat(
      process.env.CAT_OUTLIER_THETA_MAX ??
        process.env.CAT_BOUNDARY_BMAX ??
        '1.5',
    ),
    boundaryMinItems: parseInt(
      process.env.CAT_OUTLIER_MIN_ITEMS ??
        process.env.CAT_BOUNDARY_MIN_ITEMS ??
        '8',
      10,
    ),
    // Khoảng độ khó b hợp lệ của Item Bank (DC-34)
    itemBMin: parseFloat(process.env.CAT_ITEM_B_MIN ?? '-4.0'),
    itemBMax: parseFloat(process.env.CAT_ITEM_B_MAX ?? '4.0'),
    sessionGraceSeconds: parseInt(
      process.env.CAT_SESSION_GRACE_SECONDS ?? '60',
      10,
    ),
    topNItems: parseInt(process.env.CAT_TOP_N_ITEMS ?? '5', 10), // Randomized Top-N b-matching
  },

  gemini: {
    apiKey: process.env.GEMINI_API_KEY,
    model: process.env.GEMINI_MODEL ?? 'gemini-3.5-flash-lite',
  },

  eduz: {
    apiKey: process.env.EDUZ_API_KEY, // M2M API Key — không phải JWT
    // Phiên bản ngân hàng câu hỏi công bố trong test_metadata (SRS VII, Q-05c).
    // EDUZ_ITEM_BANK_VERSION được ưu tiên theo tài liệu; ITEM_BANK_VERSION là
    // tên cũ giữ tương thích ngược.
    itemBankVersion:
      process.env.EDUZ_ITEM_BANK_VERSION ??
      process.env.ITEM_BANK_VERSION ??
      '1.0.0',
  },

  mail: {
    host: process.env.SMTP_HOST ?? 'smtp.gmail.com',
    port: parseInt(process.env.SMTP_PORT ?? '465', 10),
    secure:
      process.env.SMTP_SECURE === 'true' || process.env.SMTP_PORT === '465',
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
    from: process.env.SMTP_FROM ?? 'noreply@apt.edu.vn',
    // Hàng đợi gửi email trong tiến trình (độ song song và số lần thử mỗi thư)
    queueConcurrency: parseInt(process.env.MAIL_QUEUE_CONCURRENCY ?? '3', 10),
    queueMaxAttempts: parseInt(process.env.MAIL_QUEUE_MAX_ATTEMPTS ?? '3', 10),
    queueBackoffMs: parseInt(process.env.MAIL_QUEUE_BACKOFF_MS ?? '1000', 10),
  },

  // Import tài khoản SV/GV bằng file .xlsx (S19, SRS 9b.3 L1; MD-08: ≤ 2 MB, ≤ 1000 dòng)
  accountImport: {
    maxFileBytes: parseInt(
      process.env.IMPORT_MAX_FILE_BYTES ?? String(2 * 1024 * 1024),
      10,
    ),
    maxRows: parseInt(process.env.IMPORT_MAX_ROWS ?? '1000', 10),
    maxUncompressedBytes: parseInt(
      process.env.IMPORT_MAX_UNCOMPRESSED_BYTES ?? '20971520',
      10,
    ),
    gridTtlSeconds: parseInt(process.env.IMPORT_GRID_TTL_SECONDS ?? '1800', 10),
    jobTtlSeconds: parseInt(process.env.IMPORT_JOB_TTL_SECONDS ?? '3600', 10),
    // Số tài khoản băm argon2 song song khi Lưu (thread pool mặc định của libuv là 4)
    hashConcurrency: parseInt(process.env.IMPORT_HASH_CONCURRENCY ?? '4', 10),
  },
});

export type AppConfig = ReturnType<typeof configuration>;
