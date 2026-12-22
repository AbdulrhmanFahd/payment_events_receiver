import { ConsoleLogger, type LogLevel } from '@nestjs/common';

const SEVERITY: Record<LogLevel, string> = {
  verbose: 'DEBUG',
  debug: 'DEBUG',
  log: 'INFO',
  warn: 'WARNING',
  error: 'ERROR',
  fatal: 'CRITICAL',
};

interface JsonLogOptions {
  context: string;
  logLevel: LogLevel;
  writeStreamType?: 'stdout' | 'stderr';
  errorStack?: unknown;
  params?: Record<string, unknown>;
  error?: Error;
}

/** One JSON object per line, with the `severity` field that Cloud Logging classifies entries by. */
export class CloudLoggingLogger extends ConsoleLogger {
  constructor() {
    super({ json: true });
  }

  protected override getJsonLogObject(message: unknown, options: JsonLogOptions) {
    return { severity: SEVERITY[options.logLevel], ...super.getJsonLogObject(message, options) };
  }
}
