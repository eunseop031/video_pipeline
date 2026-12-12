import { expect, test } from 'vitest';
import { ensureWav, pcmToWav, wavDurationSec } from '../src/wav.js';

test('24kHz 16bit mono PCM 48000바이트 → 1.0초 WAV', () => {
  expect(wavDurationSec(pcmToWav(Buffer.alloc(48000)))).toBeCloseTo(1.0);
});

test('RIFF/WAVE 헤더 44바이트', () => {
  const w = pcmToWav(Buffer.alloc(100));
  expect(w.length).toBe(144);
  expect(w.toString('ascii', 0, 4)).toBe('RIFF');
  expect(w.toString('ascii', 8, 12)).toBe('WAVE');
  expect(w.readUInt32LE(24)).toBe(24000);
  expect(w.readUInt16LE(34)).toBe(16);
});

test('fmt와 data 사이에 다른 청크가 있어도 길이를 계산한다', () => {
  const w = pcmToWav(Buffer.alloc(96000));
  const list = Buffer.concat([Buffer.from('LIST'), Buffer.from([4, 0, 0, 0]), Buffer.from('INFO')]);
  const odd = Buffer.concat([w.subarray(0, 36), list, w.subarray(36)]);
  expect(wavDurationSec(odd)).toBeCloseTo(2.0);
});

test('ensureWav: 이미 WAV면 그대로, 헤더 없는 PCM이면 감싼다', () => {
  const w = pcmToWav(Buffer.alloc(480));
  expect(ensureWav(w)).toBe(w);
  expect(wavDurationSec(ensureWav(Buffer.alloc(48000)))).toBeCloseTo(1.0);
});

test('WAV가 아니면 wavDurationSec는 throw', () => {
  expect(() => wavDurationSec(Buffer.from('nope'))).toThrow();
});
