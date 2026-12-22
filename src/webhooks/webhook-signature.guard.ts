import {
  Injectable,
  Logger,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import type { Env } from '../config/env.js';
import { isValidSignature } from './signature.js';

/** Lets a request through only if X-Signature matches the HMAC of its raw body. */
@Injectable()
export class WebhookSignatureGuard implements CanActivate {
  private readonly logger = new Logger(WebhookSignatureGuard.name);
  private readonly secret: string;

  constructor(config: ConfigService<Env, true>) {
    this.secret = config.get('WEBHOOK_SECRET', { infer: true });
  }

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    // WebhooksModule's raw parser leaves the bytes in req.body; a request without a body has none.
    const body: unknown = request.body;
    const rawBody = Buffer.isBuffer(body) ? body : Buffer.alloc(0);

    if (!isValidSignature(rawBody, request.header('x-signature'), this.secret)) {
      this.logger.warn('Refused a webhook whose signature does not match its body');
      throw new UnauthorizedException('Invalid signature');
    }
    return true;
  }
}
