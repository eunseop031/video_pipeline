import { expect, test } from 'vitest';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initMeta, readMeta, writeMeta } from '../src/meta.js';
import { validSpec } from './helpers/fixtures.js';

test('writeMeta → readMeta 왕복 시 한글 보존, BOM 없음, tmp 파일 없음', () => {
  const dir = mkdtempSync(join(tmpdir(), 'vp-meta-'));
  const meta = initMeta(validSpec({ topic: '토네이도는 왜 돌까' }), new Date('2026-12-12T05:30:00Z'));
  writeMeta(dir, meta);
  const back = readMeta(dir);
  expect(back.spec.topic).toBe('토네이도는 왜 돌까');
  expect(back.status).toBe('draft');
  expect(back.actualCostUsd).toBe(0);
  expect(back.clips).toEqual([]);
  expect(back.createdAt).toBe('2026-12-12T05:30:00.000Z');
  const raw = readFileSync(join(dir, 'meta.json'));
  expect(raw[0]).not.toBe(0xef);
  expect(readdirSync(dir)).toEqual(['meta.json']);
});

test('writeMeta는 updatedAt을 갱신한다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'vp-meta-'));
  const meta = initMeta(validSpec(), new Date('2020-01-01T00:00:00Z'));
  writeMeta(dir, meta);
  expect(readMeta(dir).updatedAt > '2020-01-01T00:00:00.000Z').toBe(true);
});
