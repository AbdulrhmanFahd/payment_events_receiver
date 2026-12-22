import {
  BadRequestException,
  Injectable,
  type ArgumentMetadata,
  type PipeTransform,
} from '@nestjs/common';

/** Parses the request body, kept as raw bytes for the signature check, as JSON. */
@Injectable()
export class ParseJsonPipe implements PipeTransform<unknown, unknown> {
  transform(value: unknown, metadata: ArgumentMetadata): unknown {
    if (metadata.type !== 'body') {
      return value;
    }
    if (!Buffer.isBuffer(value) || value.length === 0) {
      throw new BadRequestException('The body must be a JSON event');
    }
    try {
      return JSON.parse(value.toString('utf8'), rejectUnstorableText);
    } catch (error) {
      if (error instanceof BadRequestException) {
        throw error;
      }
      throw new BadRequestException('The body is not valid JSON');
    }
  }
}

// PostgreSQL rejects NUL characters and unpaired surrogates in text and jsonb. Storing such an
// event would fail on every retry with a 500, so it is refused once, as invalid.
function rejectUnstorableText(key: string, value: unknown): unknown {
  if (!isStorable(key) || (typeof value === 'string' && !isStorable(value))) {
    throw new BadRequestException(
      'The body contains text that cannot be stored: a NUL character or an unpaired surrogate',
    );
  }
  return value;
}

function isStorable(text: string): boolean {
  return !text.includes('\u0000') && text.isWellFormed();
}
