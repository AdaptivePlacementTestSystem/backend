import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { MailModule } from '../mail/mail.module';
import { LanguageProfileController } from './presentation/language-profile.controller';
import { GetProfileUseCase } from './application/use-cases/get-profile.use-case';
import { GetStudentHistoryUseCase } from './application/use-cases/get-student-history.use-case';
import { ExportForEduZUseCase } from './application/use-cases/export-for-eduz.use-case';
import { SendAcademicAdviceUseCase } from './application/use-cases/send-academic-advice.use-case';
import { ExportProfilePdfUseCase } from './application/use-cases/export-profile-pdf.use-case';
import { PROFILE_PDF_GENERATOR } from './domain/ports/profile-pdf-generator.port';
import { PdfKitProfileGenerator } from './infrastructure/pdf/pdfkit-profile.generator';
import { PrismaLanguageProfileRepository } from './infrastructure/persistence/prisma-language-profile.repository';
import { PrismaProfileTargetLookup } from './infrastructure/persistence/prisma-profile-target.lookup';
import { ProfileAccessGuard } from './presentation/guards/profile-access.guard';
import { EduZApiKeyGuard } from './presentation/guards/eduz-api-key.guard';

@Module({
  imports: [AuthModule, MailModule],
  controllers: [LanguageProfileController],
  providers: [
    GetProfileUseCase,
    GetStudentHistoryUseCase,
    ExportForEduZUseCase,
    SendAcademicAdviceUseCase,
    ExportProfilePdfUseCase,
    {
      provide: PROFILE_PDF_GENERATOR,
      useClass: PdfKitProfileGenerator,
    },
    PrismaLanguageProfileRepository,
    PrismaProfileTargetLookup,
    ProfileAccessGuard,
    EduZApiKeyGuard,
  ],
  exports: [
    PrismaLanguageProfileRepository,
    GetProfileUseCase,
    GetStudentHistoryUseCase,
  ],
})
export class LanguageProfileModule {}
