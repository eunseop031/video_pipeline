import { expect, test } from 'vitest';
import { estimateCost } from '../src/cost.js';
import { scenesOf, validSpec } from './helpers/fixtures.js';

const p = { videoUsdPerSecond: 0.07, ttsUsdPerScene: 0.01 };

test('60초 기본 단가: 4×15×0.07 + 4×0.01 = 4.24', () => {
  const e = estimateCost(validSpec(), p, 10);
  expect(e.clipsToGenerate).toBe(4);
  expect(e.videoSeconds).toBe(60);
  expect(e.videoUsd).toBeCloseTo(4.2);
  expect(e.ttsUsd).toBeCloseTo(0.04);
  expect(e.totalUsd).toBeCloseTo(4.24);
  expect(e.capUsd).toBe(10);
  expect(e.exceedsCap).toBe(false);
});

test('15초는 클립 1개', () => {
  const e = estimateCost(validSpec({ durationSec: 15, scenes: scenesOf(1) }), p, 10);
  expect(e.totalUsd).toBeCloseTo(1.06);
});

test('단가가 올라 상한 초과면 exceedsCap', () => {
  const e = estimateCost(validSpec(), { videoUsdPerSecond: 0.2, ttsUsdPerScene: 0.01 }, 10);
  expect(e.totalUsd).toBeCloseTo(12.04);
  expect(e.exceedsCap).toBe(true);
});

test('정확히 상한과 같으면 초과 아님', () => {
  expect(estimateCost(validSpec(), p, 4.24).exceedsCap).toBe(false);
});

test('이미 있는 클립 2개는 영상 비용에서 제외 (TTS는 전체)', () => {
  const e = estimateCost(validSpec(), p, 10, 2);
  expect(e.clipsToGenerate).toBe(2);
  expect(e.videoUsd).toBeCloseTo(2.1);
  expect(e.totalUsd).toBeCloseTo(2.14);
});

test('금액은 센트 단위 반올림', () => {
  const e = estimateCost(validSpec(), { videoUsdPerSecond: 0.0333, ttsUsdPerScene: 0.0049 }, 10);
  expect(e.videoUsd).toBe(2);
  expect(e.ttsUsd).toBe(0.02);
  expect(e.totalUsd).toBe(2.02);
});

test('[I3] 단가가 숫자가 아니면 throw (NaN으로 상한이 꺼지지 않게)', () => {
  expect(() => estimateCost(validSpec(), { videoUsdPerSecond: NaN, ttsUsdPerScene: 0.01 }, 10)).toThrow();
  expect(() => estimateCost(validSpec(), p, NaN)).toThrow();
});
