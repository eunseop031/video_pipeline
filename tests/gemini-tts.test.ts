import { expect, test } from 'vitest';
import { GeminiTts } from '../src/tts/gemini.js';
import { pcmToWav, wavDurationSec } from '../src/wav.js';

test('Interactions API로 음성을 요청하고 WAV를 돌려준다', async () => {
  const created: any[] = [];
  const wav = pcmToWav(Buffer.alloc(48000));
  const client = { interactions: { create: async (p: any) => { created.push(p); return { id: 'i', status: 'completed', output_audio: { data: wav.toString('base64') } }; } } };
  const tts = new GeminiTts('k', 'gemini-3.8-flash-tts', 'Kore', { client });
  const out = await tts.synthesize('안녕하세요.');
  expect(wavDurationSec(out)).toBeCloseTo(1);
  expect(created[0]).toMatchObject({
    model: 'gemini-3.8-flash-tts', input: '안녕하세요.',
    response_format: { type: 'audio', mime_type: 'audio/wav' }, generation_config: { speech_config: [{ voice: 'Kore' }] },
  });
});

test('헤더 없는 PCM 응답도 WAV로 감싼다', async () => {
  const client = { interactions: { create: async () => ({ id: 'i', status: 'completed', output_audio: { data: Buffer.alloc(48000).toString('base64') } }) } };
  const out = await new GeminiTts('k', 'm', 'Kore', { client }).synthesize('a');
  expect(wavDurationSec(out)).toBeCloseTo(1);
});

test('오디오가 없으면 throw', async () => {
  const client = { interactions: { create: async () => ({ id: 'i', status: 'failed' }) } };
  await expect(new GeminiTts('k', 'm', 'Kore', { client }).synthesize('a')).rejects.toThrow(/오디오/);
});

test('[I4] 음성 지정은 SDK 타입대로 generation_config.speech_config에 넣는다', async () => {
  const created: any[] = [];
  const wav = pcmToWav(Buffer.alloc(480));
  const client = { interactions: { create: async (p: any) => { created.push(p); return { output_audio: { data: wav.toString('base64') } }; } } };
  await new GeminiTts('k', 'm', 'Kore', { client }).synthesize('a');
  expect(created[0].generation_config).toEqual({ speech_config: [{ voice: 'Kore' }] });
  expect(created[0].speech_config).toBeUndefined();
});
