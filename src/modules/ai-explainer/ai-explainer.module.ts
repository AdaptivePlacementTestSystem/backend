import { Module } from '@nestjs/common';

/**
 * AiExplainerModule — giữ chỗ theo cấu trúc module SRS Mục III.
 * Lời giải được sinh cùng lời gọi sinh câu của lô (DC-31) trong `item-generation`
 * qua `llm-gateway`; SV xem lời giải qua `GET /sessions/:id/review`.
 * `GeminiFlashProvider` đã gỡ (11/12/2026) vì không còn nơi gọi sau khi gỡ
 * `POST /items/generate-explanation` (Q5).
 */
@Module({})
export class AiExplainerModule {}
