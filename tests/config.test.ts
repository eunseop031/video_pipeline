import { afterEach, beforeEach, expect, test } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join } from 'node:path';
import { configDir, loadConfig, saveConfig } from '../src/config.js';
import { ConfigError } from '../src/errors.js';

let dir: string;
const savedEnv = { ...process.env };
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'vp-config-'));
  delete process.env.GEMINI_API_KEY;
  delete process.env.VIDEO_PIPELINE_HOME;
});
afterEach(() => { process.env = { ...savedEnv }; });

test('설정 파일이 없으면 /video-setup을 안내하는 ConfigError', () => {
  expect(() => loadConfig(dir)).toThrow(ConfigError);
  expect(() => loadConfig(dir)).toThrow(/video-setup/);
});

test('API 키가 비어 있으면 ConfigError', () => {
  saveConfig({ geminiApiKey: '' }, dir);
  expect(() => loadConfig(dir)).toThrow(/video-setup/);
});

test('저장한 값은 기본값 위에 병합된다', () => {
  saveConfig({ geminiApiKey: 'k', costCapUsd: 5 }, dir);
  const c = loadConfig(dir);
  expect(c.costCapUsd).toBe(5);
  expect(c.pricing.videoUsdPerSecond).toBe(0.07);
  expect(c.pricing.ttsUsdPerScene).toBe(0.01);
});

test('pricing은 일부만 저장해도 나머지 기본값을 유지', () => {
  saveConfig({ geminiApiKey: 'k', pricing: { videoUsdPerSecond: 0.1 } as any }, dir);
  const c = loadConfig(dir);
  expect(c.pricing.videoUsdPerSecond).toBe(0.1);
  expect(c.pricing.ttsUsdPerScene).toBe(0.01);
});

test('GEMINI_API_KEY 환경변수가 파일 값보다 우선', () => {
  saveConfig({ geminiApiKey: 'file-key' }, dir);
  process.env.GEMINI_API_KEY = 'env-key';
  expect(loadConfig(dir).geminiApiKey).toBe('env-key');
});

test('파일이 없어도 GEMINI_API_KEY가 있으면 기본값으로 로드', () => {
  process.env.GEMINI_API_KEY = 'env-key';
  expect(loadConfig(dir).costCapUsd).toBe(10);
});

test('configDir은 VIDEO_PIPELINE_HOME을 따르고, 없으면 ~/.video-pipeline', () => {
  expect(configDir()).toBe(join(homedir(), '.video-pipeline'));
  process.env.VIDEO_PIPELINE_HOME = dir;
  expect(configDir()).toBe(dir);
});

test('saveConfig는 기존 값을 보존하며 부분 갱신', () => {
  saveConfig({ geminiApiKey: 'k' }, dir);
  saveConfig({ costCapUsd: 7 }, dir);
  const c = loadConfig(dir);
  expect(c.geminiApiKey).toBe('k');
  expect(c.costCapUsd).toBe(7);
});

test('설정 파일이 깨진 JSON이면 ConfigError', async () => {
  const { writeFileSync } = await import('node:fs');
  writeFileSync(join(dir, 'config.json'), '{not json');
  expect(() => loadConfig(dir)).toThrow(ConfigError);
});

test('자막 폰트 기본값은 OS별 한글 폰트', async () => {
  const { defaultSubtitleFont } = await import('../src/config.js');
  expect(defaultSubtitleFont('win32')).toBe('Malgun Gothic');
  expect(defaultSubtitleFont('darwin')).toBe('Apple SD Gothic Neo');
  expect(defaultSubtitleFont('linux')).toBe('Noto Sans CJK KR');
});

test('requireKey false면 설정 파일이 없어도 기본값을 준다', () => {
  expect(loadConfig(dir, { requireKey: false }).costCapUsd).toBe(10);
  expect(loadConfig(dir, { requireKey: false }).geminiApiKey).toBe('');
});

test.each([
  [{ costCapUsd: 'abc' }],
  [{ costCapUsd: -1 }],
  [{ pricing: { videoUsdPerSecond: '0,07' } }],
  [{ pricing: { ttsUsdPerScene: null } }],
])('[I3] 비용 관련 값이 유한한 양수가 아니면 ConfigError (%j)', async (bad) => {
  const { writeFileSync } = await import('node:fs');
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ geminiApiKey: 'k', ...bad }));
  expect(() => loadConfig(dir)).toThrow(ConfigError);
  expect(() => loadConfig(dir, { requireKey: false })).toThrow(ConfigError);
});

test('[I3] config.json BOM 무시', async () => {
  const { writeFileSync } = await import('node:fs');
  writeFileSync(join(dir, 'config.json'), '﻿' + JSON.stringify({ geminiApiKey: 'k' }));
  expect(loadConfig(dir).geminiApiKey).toBe('k');
});
