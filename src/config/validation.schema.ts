import * as Joi from 'joi';

/**
 * Validate biến môi trường bắt buộc khi khởi động ứng dụng.
 * App sẽ crash ngay nếu thiếu — tốt hơn crash ngầm khi runtime.
 */
export const validationSchema = Joi.object({
  // App
  PORT: Joi.number().default(3001),
  NODE_ENV: Joi.string()
    .valid('development', 'production', 'test')
    .default('development'),
  API_PREFIX: Joi.string().default('api/v1'),
  CORS_ORIGINS: Joi.string().optional(),
  FRONTEND_URL: Joi.string().uri().optional(),
  REVIEW_ENABLED: Joi.boolean().default(true),

  // Database — bắt buộc
  DATABASE_URL: Joi.string().required(),

  // Redis
  REDIS_HOST: Joi.string().default('localhost'),
  REDIS_PORT: Joi.number().default(6379),
  REDIS_TTL_SECONDS: Joi.number().default(7200),

  // JWT — bắt buộc
  JWT_SECRET: Joi.string().min(32).required(),
  JWT_EXPIRES_IN: Joi.string().default('1h'),

  // Rate-limit đăng nhập / quên mật khẩu (DECISIONS_LOG #134, D3)
  RATE_LIMIT_LOGIN_LIMIT: Joi.number().integer().positive().default(5),
  RATE_LIMIT_LOGIN_TTL_SECONDS: Joi.number().integer().positive().default(60),
  RATE_LIMIT_FORGOT_LIMIT: Joi.number().integer().positive().default(3),
  RATE_LIMIT_FORGOT_TTL_SECONDS: Joi.number()
    .integer()
    .positive()
    .default(3600),

  RATE_LIMIT_RESET_LIMIT: Joi.number().integer().positive().default(20),
  RATE_LIMIT_RESET_TTL_SECONDS: Joi.number().integer().positive().default(60),
  RATE_LIMIT_LOGIN_IP_FAILURE_LIMIT: Joi.number()
    .integer()
    .positive()
    .default(100),
  RATE_LIMIT_LOGIN_IP_FAILURE_TTL_SECONDS: Joi.number()
    .integer()
    .positive()
    .default(600),
  // Số tầng reverse proxy tin cậy (Nginx = 1); 0 = không tin X-Forwarded-For
  TRUST_PROXY_HOPS: Joi.number().integer().min(0).default(1),

  // Import tài khoản bằng file và hàng đợi email (đều có default)
  IMPORT_MAX_FILE_BYTES: Joi.number().integer().positive().default(2097152),
  IMPORT_MAX_ROWS: Joi.number().integer().positive().default(1000),
  IMPORT_MAX_UNCOMPRESSED_BYTES: Joi.number()
    .integer()
    .positive()
    .default(20971520),
  AI_REFERENCE_EXAMPLES: Joi.number().integer().min(3).max(5).default(5),
  IMPORT_GRID_TTL_SECONDS: Joi.number().integer().positive().default(1800),
  IMPORT_JOB_TTL_SECONDS: Joi.number().integer().positive().default(3600),
  IMPORT_HASH_CONCURRENCY: Joi.number().integer().positive().default(4),
  MAIL_QUEUE_CONCURRENCY: Joi.number().integer().positive().default(3),
  MAIL_QUEUE_MAX_ATTEMPTS: Joi.number().integer().positive().default(3),
  MAIL_QUEUE_BACKOFF_MS: Joi.number().integer().min(0).default(1000),

  // CAT params — tất cả có default, không bắt buộc
  CAT_THETA_INIT: Joi.number().default(-0.5),
  CAT_PRIOR_MEAN: Joi.number().default(0.0),
  CAT_PRIOR_VARIANCE: Joi.number().positive().default(1.0),
  // D-05: lưới EAP khóa cứng 41 điểm; env chỉ chấp nhận 41 (hoặc bỏ trống).
  CAT_QUADRATURE_POINTS: Joi.number().valid(41).default(41),
  CAT_MAX_ITEMS: Joi.number().integer().positive().default(25),
  CAT_SE_THRESHOLD: Joi.number().positive().default(0.45),
  CAT_SE_MEDIUM_THRESHOLD: Joi.number().positive().default(0.6),
  // Outlier Early Stop (ngưỡng θ)
  CAT_OUTLIER_THETA_MIN: Joi.number().default(-2.5),
  CAT_OUTLIER_THETA_MAX: Joi.number().default(1.5),
  CAT_OUTLIER_MIN_ITEMS: Joi.number().integer().positive().default(8),
  // Ngưỡng hội tụ ΔSE trong 3 câu liên tiếp (SRS Mục 4.5 & DC-46)
  CAT_OUTLIER_SE_DELTA: Joi.number().positive().default(0.01),
  // Tương thích ngược
  CAT_BOUNDARY_BMIN: Joi.number().default(-2.5),
  CAT_BOUNDARY_BMAX: Joi.number().default(1.5),
  CAT_BOUNDARY_MIN_ITEMS: Joi.number().integer().positive().default(8),
  // Khoảng độ khó b hợp lệ của Item Bank (DC-34)
  CAT_ITEM_B_MIN: Joi.number().default(-4.0),
  CAT_ITEM_B_MAX: Joi.number().default(4.0),
  CAT_SESSION_GRACE_SECONDS: Joi.number().integer().positive().default(60),
  CAT_TOP_N_ITEMS: Joi.number().integer().min(1).default(5),

  // Gemini & Groq (G5 cross-model verification)
  GEMINI_API_KEY: Joi.string().optional(),
  AI_GENERATION_MAX_ITEMS: Joi.number().integer().min(1).max(50).default(50),
  AI_GENERATION_CHUNK_SIZE: Joi.number().integer().min(1).max(20).default(10),
  AI_GENERATION_DELAY_MS: Joi.number().integer().min(0).max(60000).default(0),
  AI_CHECK_BATCH_SIZE: Joi.number().integer().min(1).max(10).default(5),
  AI_CHECK_DELAY_MS: Joi.number().integer().min(0).max(60000).default(0),
  AI_ERROR_LOG_FILE: Joi.string().allow('').optional(),
  GEMINI_MODEL: Joi.string().default('gemini-3.5-flash-lite'),
  GROQ_API_KEY: Joi.string().allow('').optional(),
  GROQ_MODEL: Joi.string().default('openai/gpt-oss-20b'),

  // EduZ M2M
  EDUZ_API_KEY: Joi.string().optional(),
  // Phiên bản ngân hàng câu hỏi trong test_metadata (SRS VII, Q-05c)
  // Không đặt default ở đây: Joi sẽ ghi giá trị vào process.env trước khi
  // configuration.ts chạy, khiến EDUZ_ITEM_BANK_VERSION bị bỏ qua.
  ITEM_BANK_VERSION: Joi.string().optional(),
  EDUZ_ITEM_BANK_VERSION: Joi.string().optional(),

  // Mail / SMTP
  SMTP_HOST: Joi.string().optional(),
  SMTP_PORT: Joi.number().optional(),
  SMTP_SECURE: Joi.boolean().optional(),
  SMTP_USER: Joi.string().optional(),
  SMTP_PASS: Joi.string().optional(),
  SMTP_FROM: Joi.string().optional(),
});
