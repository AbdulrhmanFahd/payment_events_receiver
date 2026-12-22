import { ConsoleLogger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { APP_OPTIONS, configureApp } from './app.setup.js';
import { CloudLoggingLogger } from './cloud-logging.logger.js';
import type { Env } from './config/env.js';

const app = await NestFactory.create<NestExpressApplication>(AppModule, {
  ...APP_OPTIONS,
  // Cloud Run sets K_SERVICE: there, JSON lines that Cloud Logging indexes; elsewhere, readable text.
  logger: process.env.K_SERVICE ? new CloudLoggingLogger() : new ConsoleLogger(),
});
configureApp(app);

const config = app.get<ConfigService<Env, true>>(ConfigService);
await app.listen(config.get('PORT', { infer: true }));
