import { BadRequestException, type ArgumentMetadata } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { ParseJsonPipe } from './parse-json.pipe.js';

const pipe = new ParseJsonPipe();
const body: ArgumentMetadata = { type: 'body' };

function parse(text: string): unknown {
  return pipe.transform(Buffer.from(text, 'utf8'), body);
}

describe('ParseJsonPipe', () => {
  it('parses the raw body as JSON', () => {
    expect(parse('{"id":"evt_0001","data":{"amount":15075}}')).toEqual({
      id: 'evt_0001',
      data: { amount: 15075 },
    });
  });

  it('leaves parameters other than the body alone', () => {
    expect(pipe.transform('pay_1042', { type: 'param' })).toBe('pay_1042');
  });

  it.each([
    ['no body', undefined],
    ['an empty body', Buffer.alloc(0)],
  ])('refuses %s', (_name, value) => {
    expect(() => pipe.transform(value, body)).toThrow(BadRequestException);
  });

  it('refuses a body that is not JSON', () => {
    expect(() => parse('{"id": "evt_')).toThrow('not valid JSON');
  });

  // Each of these is valid JSON that PostgreSQL would refuse to store, on every retry.
  it.each([
    ['a NUL character in a value', '{"id":"evt_\\u0000"}'],
    ['a NUL character in a key', '{"extra\\u0000":1}'],
    ['an unpaired high surrogate', '{"note":"\\ud800"}'],
    ['an unpaired low surrogate', '{"data":{"note":"\\udc00x"}}'],
  ])('refuses %s', (_name, text) => {
    expect(() => parse(text)).toThrow('cannot be stored');
  });

  it('accepts characters outside the basic plane, written as surrogate pairs', () => {
    expect(parse('{"note":"\\ud83d\\udcb3"}')).toEqual({ note: '💳' });
  });
});
