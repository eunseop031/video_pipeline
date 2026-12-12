import { expect, test } from 'vitest';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { planTempo, synthesizeScenes, SLOT_SEC } from '../src/narrate.js';
import { readMeta } from '../src/meta.js';
import { NarrationTooLongError } from '../src/errors.js';
import { FakeTts, makeJob, validSpec } from './helpers/fixtures.js';

test('14.5초 이하면 템포 1', () => {
  expect(SLOT_SEC).toBe(14.5);
  expect(planTempo(0, 12)).toBe(1);
  expect(planTempo(0, 14.5)).toBe(1);
});

test('16초면 16/14.5 배속', () => {
  expect(planTempo(0, 16)).toBeCloseTo(16 / 14.5);
});

test('18.2초(>14.5×1.25)면 장면 번호를 담은 NarrationTooLongError', () => {
  expect(() => planTempo(2, 18.2)).toThrow(NarrationTooLongError);
  expect(() => planTempo(2, 18.2)).toThrow(/3번째 장면/);
});

test('synthesizeScenes: 장면별 wav 저장, 모든 호출이 같은 voice, meta.narration 기록, status narrated', async () => {
  const dir = makeJob();
  const tts = new FakeTts();
  const m = await synthesizeScenes(dir, tts, 0.01);
  expect(tts.calls.map((c) => c.text)).toEqual(validSpec().scenes.map((s) => s.narration));
  expect(new Set(tts.calls.map((c) => c.voice)).size).toBe(1);
  for (const n of ['01', '02', '03', '04']) expect(existsSync(join(dir, 'narration', `scene-${n}.wav`))).toBe(true);
  expect(m.narration?.scenes).toHaveLength(4);
  expect(m.narration?.scenes[0].tempo).toBe(1);
  expect(m.narration?.model).toBe('fake-tts');
  expect(m.narration?.voice).toBe('Kore');
  expect(m.status).toBe('narrated');
  expect(m.actualCostUsd).toBeCloseTo(0.04);
});

test('조금 긴 장면은 tempo가 기록되고 durationSec는 조정 후 길이', async () => {
  const dir = makeJob();
  const tts = new FakeTts('Kore', 16 / [...validSpec().scenes[0].narration].length);
  const m = await synthesizeScenes(dir, tts);
  expect(m.narration?.scenes[0].tempo).toBeCloseTo(16 / 14.5, 2);
  expect(m.narration?.scenes[0].durationSec).toBeCloseTo(14.5, 1);
});

test('한 장면이라도 너무 길면 NarrationTooLongError, meta는 그대로', async () => {
  const dir = makeJob();
  await expect(synthesizeScenes(dir, new FakeTts('Kore', 1))).rejects.toThrow(NarrationTooLongError);
  const m = readMeta(dir);
  expect(m.narration).toBeUndefined();
  expect(m.status).toBe('draft');
  expect(m.actualCostUsd).toBe(0);
});

test('이미 나레이션이 있으면 TTS를 다시 부르지 않는다', async () => {
  const dir = makeJob();
  await synthesizeScenes(dir, new FakeTts());
  const tts = new FakeTts();
  await synthesizeScenes(dir, tts);
  expect(tts.calls).toHaveLength(0);
});

test('generated 상태에서 나레이션을 만들면 status는 generated 유지', async () => {
  const dir = makeJob();
  const { writeMeta } = await import('../src/meta.js');
  const m0 = readMeta(dir); m0.status = 'generated'; writeMeta(dir, m0);
  expect((await synthesizeScenes(dir, new FakeTts())).status).toBe('generated');
});
