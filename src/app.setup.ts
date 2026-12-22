import type { INestApplication, NestApplicationOptions } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AdmissionQueue } from './admission/admission-queue.js';
import { admissionControl } from './admission/admission.middleware.js';
import type { Env } from './config/env.js';

/** Options for creating the app, shared by main.ts and the e2e tests so tests run what production runs. */
export const APP_OPTIONS = {
  // Each module installs the body parser its routes need: the webhook route must keep the raw
  // bytes until their signature is checked (ADR 0002).
  bodyParser: false,
} as const satisfies NestApplicationOptions;

export function configureApp(app: INestApplication): void {
  app.enableShutdownHooks();
  // Helmet's defaults, and no X-Powered-By header.
  app.useSecurityHeaders();

  // Ahead of every route, so a request beyond the limits is refused before its body is read
  // (ADR 0007).
  const config = app.get<ConfigService<Env, true>>(ConfigService);
  app.use(
    admissionControl(
      new AdmissionQueue({
        concurrency: config.get('MAX_CONCURRENT_REQUESTS', { infer: true }),
        queueLength: config.get('MAX_QUEUED_REQUESTS', { infer: true }),
        maxWaitMs: config.get('MAX_QUEUE_WAIT_MS', { infer: true }),
      }),
    ),
  );

  SwaggerModule.setup('docs', app, () =>
    SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .setTitle('Payment events receiver')
        .setDescription(
          'Receives signed payment events from the payment provider and serves the current state of each payment.',
        )
        .setVersion('1.0.0')
        .build(),
    ),
  );
}
