import { afterEach, describe, expect, it, vi } from 'vitest';
import { CloudLoggingLogger } from './cloud-logging.logger.js';

describe('CloudLoggingLogger', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('writes one JSON object per line, with the severity Cloud Logging reads', () => {
    const lines: string[] = [];
    const capture = ((chunk: unknown) => {
      lines.push(String(chunk));
      return true;
    }) as typeof process.stdout.write;
    vi.spyOn(process.stdout, 'write').mockImplementation(capture);
    vi.spyOn(process.stderr, 'write').mockImplementation(capture);

    const logger = new CloudLoggingLogger();
    logger.log('Stored payment.paid evt_0002 for pay_1042', 'PaymentsService');
    logger.warn('Refused a webhook', 'WebhookSignatureGuard');
    logger.error('Event id evt_0001 was reused', undefined, 'PaymentsService');

    expect(lines.map((line) => JSON.parse(line) as unknown)).toEqual([
      expect.objectContaining({
        severity: 'INFO',
        message: 'Stored payment.paid evt_0002 for pay_1042',
        context: 'PaymentsService',
      }),
      expect.objectContaining({ severity: 'WARNING', context: 'WebhookSignatureGuard' }),
      expect.objectContaining({ severity: 'ERROR', context: 'PaymentsService' }),
    ]);
  });
});
