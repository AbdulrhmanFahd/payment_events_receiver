import type { NextFunction, Request, Response } from 'express';
import type { AdmissionQueue } from './admission-queue.js';

/**
 * Admits every request through the queue before anything reads its body. A refused request gets
 * 503 with Retry-After: payment providers answer it by delivering the event again later.
 */
export function admissionControl(queue: AdmissionQueue, retryAfterSeconds = 5) {
  return (request: Request, response: Response, next: NextFunction): void => {
    void queue.enter().then((release) => {
      if (!release) {
        response
          .status(503)
          .set('Retry-After', String(retryAfterSeconds))
          .json({ statusCode: 503, error: 'Service Unavailable', message: 'Busy; retry later' });
        return;
      }
      // 'close' fires once the response is sent, and also if the caller goes away first.
      response.once('close', release);
      if (request.destroyed) {
        release();
        return;
      }
      next();
    });
  };
}
