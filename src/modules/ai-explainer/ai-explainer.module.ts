import { Module } from '@nestjs/common';
import { GeminiFlashProvider } from './infrastructure/providers/gemini-flash.provider';

@Module({
  providers: [GeminiFlashProvider],
  exports: [GeminiFlashProvider],
})
export class AiExplainerModule {}
