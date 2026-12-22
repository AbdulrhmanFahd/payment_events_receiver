import type { INestApplication, NestApplicationOptions } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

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
