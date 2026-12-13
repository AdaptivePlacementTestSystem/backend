import {
  Injectable,
  CanActivate,
  ExecutionContext,
  UnauthorizedException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { UserRole } from '../../../auth/domain/enums/user-role.enum';
import { timingSafeEqual } from 'crypto';

/**
 * EduzApiKeyGuard — Machine-to-Machine guard cho EduZ Ecosystem (Mục 15.4, R-16).
 * Đọc header X-Eduz-API-Key, so sánh thời gian hằng (fail-closed 503 khi chưa cấu hình).
 */
@Injectable()
export class EduzApiKeyGuard implements CanActivate {
  private readonly validApiKey: string | null;

  constructor(configService: ConfigService) {
    const configuredKey =
      configService.get<string>('EDUZ_API_KEY') || process.env.EDUZ_API_KEY;
    const trimmedKey = configuredKey?.trim();
    this.validApiKey = trimmedKey ? trimmedKey : null;
  }

  canActivate(context: ExecutionContext): boolean {
    if (!this.validApiKey) {
      throw new ServiceUnavailableException(
        'Cổng tích hợp EduZ chưa được cấu hình API Key trên máy chủ',
      );
    }

    const request = context.switchToHttp().getRequest();
    const apiKey = request.headers['x-eduz-api-key'];

    if (!apiKey || typeof apiKey !== 'string') {
      throw new UnauthorizedException(
        'Thiếu API Key EduZ trong header X-Eduz-API-Key',
      );
    }

    const keyBuf = Buffer.from(apiKey);
    const validBuf = Buffer.from(this.validApiKey);
    if (
      keyBuf.length !== validBuf.length ||
      !timingSafeEqual(keyBuf, validBuf)
    ) {
      throw new UnauthorizedException('API Key không hợp lệ');
    }

    request.user = {
      sub: 'eduz-service-system',
      role: UserRole.EDUZ_SERVICE,
    };

    return true;
  }
}

export { EduzApiKeyGuard as EduZApiKeyGuard };
