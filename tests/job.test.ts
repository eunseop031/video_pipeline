import { expect, test } from 'vitest';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import {
  buildClipPrompt, createJobDir, validateSpec, NO_TEXT_CLAUSE, NO_VOICE_CLAUSE,
  type DurationSec,
} from '../src/job.js';
import { SpecError } from '../src/errors.js';
import { scenesOf, validSpec } from './helpers/fixtures.js';

function details(fn: () => unknown): string[] {
  try { fn(); } catch (e) { if (e instanceof SpecError) return e.details as string[]; throw e; }
  throw new Error('SpecError가 나지 않음');
}

test.each([[15, 1], [30, 2], [45, 3], [60, 4]])('%i초는 장면 %i개', (d, n) => {
  expect(validateSpec(validSpec({ durationSec: d as DurationSec, scenes: scenesOf(n) })).scenes).toHaveLength(n);
});

test('장면 수가 길이와 안 맞으면 SpecError', () => {
  expect(() => validateSpec(validSpec({ durationSec: 30, scenes: scenesOf(4) }))).toThrow(SpecError);
});

test('허용되지 않은 길이(20초)는 SpecError', () => {
  expect(() => validateSpec(validSpec({ durationSec: 20 as DurationSec, scenes: scenesOf(1) }))).toThrow(SpecError);
});

test('객체가 아닌 입력은 SpecError', () => {
  expect(() => validateSpec('hello')).toThrow(SpecError);
  expect(() => validateSpec(null)).toThrow(SpecError);
});

test.each(['여러분의 생각은 어떠신가요?', '구독과 좋아요 부탁드려요.', '댓글로 알려주세요.', '정말 놀랍지 않나요?'])(
  '금지 나레이션 "%s"는 SpecError', (line) => {
    const spec = validSpec();
    spec.scenes[1].narration = line;
    expect(() => validateSpec(spec)).toThrow(SpecError);
  });

test('마지막 장면이 질문으로 끝나면 SpecError', () => {
  const spec = validSpec();
  spec.scenes[3].narration = '그렇다면 번개는 어떨까?';
  expect(() => validateSpec(spec)).toThrow(SpecError);
});

test('15초 hook 장면은 질문으로 시작해도 된다', () => {
  const spec = validSpec({ durationSec: 15, scenes: scenesOf(1) });
  spec.scenes[0].narration = '토네이도는 왜 돌까? 바람 차이가 공기를 회전시킵니다.';
  expect(validateSpec(spec).scenes).toHaveLength(1);
});

test('나레이션 85자 초과는 SpecError, 메시지에 장면 번호 포함', () => {
  const spec = validSpec();
  spec.scenes[2].narration = '가'.repeat(86) + '.';
  const d = details(() => validateSpec(spec));
  expect(d.join('\n')).toMatch(/3번째 장면/);
});

test('빈 나레이션·프롬프트는 SpecError', () => {
  const spec = validSpec();
  spec.scenes[0].narration = ' ';
  spec.scenes[1].prompt = '';
  expect(details(() => validateSpec(spec)).length).toBeGreaterThanOrEqual(2);
});

test('문제가 여러 개면 한 번에 모두 details에 담는다', () => {
  const spec = validSpec({ durationSec: 30, scenes: scenesOf(4) });
  spec.scenes[0].narration = '구독 부탁드립니다.';
  expect(details(() => validateSpec(spec)).length).toBeGreaterThanOrEqual(2);
});

test('#shorts가 없으면 맨 앞에 추가, 중복 없음', () => {
  expect(validateSpec(validSpec({ hashtags: ['#과학'] })).hashtags).toEqual(['#shorts', '#과학']);
  expect(validateSpec(validSpec({ hashtags: ['과학', '#Shorts', '#과학'] })).hashtags).toEqual(['#Shorts', '#과학']);
});

test('제목 100자 초과는 SpecError', () => {
  expect(() => validateSpec(validSpec({ title: '가'.repeat(101) }))).toThrow(SpecError);
});

test('설명에 URL이 있으면 SpecError (출처는 meta.json에만)', () => {
  expect(() => validateSpec(validSpec({ description: '출처: https://example.com' }))).toThrow(SpecError);
});

test('sources가 비어 있으면 SpecError (사실 검증 필수)', () => {
  expect(() => validateSpec(validSpec({ sources: [] }))).toThrow(SpecError);
});

test('출처 url이 http(s)가 아니면 SpecError', () => {
  expect(() => validateSpec(validSpec({ sources: [{ url: 'not a url' }] }))).toThrow(SpecError);
});

test('slug는 [a-z0-9-]로 정리, 비면 "video"', () => {
  expect(validateSpec(validSpec({ slug: 'Tornado Spin!!' })).slug).toBe('tornado-spin');
  expect(validateSpec(validSpec({ slug: '토네이도' })).slug).toBe('video');
});

test('topicSource는 suggested|manual만', () => {
  expect(() => validateSpec(validSpec({ topicSource: 'auto' as any }))).toThrow(SpecError);
});

test('buildClipPrompt는 공통 스타일 + 장면 프롬프트 + NO_TEXT + NO_VOICE', () => {
  const spec = validSpec();
  const p = buildClipPrompt(spec, 1);
  expect(p).toContain(spec.stylePrompt);
  expect(p).toContain(spec.scenes[1].prompt);
  expect(p).toContain(NO_TEXT_CLAUSE);
  expect(p).toContain(NO_VOICE_CLAUSE);
  expect(p.indexOf(spec.stylePrompt)).toBeLessThan(p.indexOf(spec.scenes[1].prompt));
});

test('createJobDir은 output/20261212_1430_tornado-spin/clips 생성', () => {
  const root = mkdtempSync(join(tmpdir(), 'vp-job-'));
  const d = createJobDir(validSpec({ slug: 'tornado-spin' }), root, new Date(2026, 11, 12, 14, 30));
  expect(basename(d)).toBe('20261212_1430_tornado-spin');
  expect(existsSync(join(d, 'clips'))).toBe(true);
});

test('같은 분에 같은 slug면 _2 접미사로 새 폴더', () => {
  const root = mkdtempSync(join(tmpdir(), 'vp-job-'));
  const now = new Date(2026, 11, 12, 14, 30);
  createJobDir(validSpec(), root, now);
  expect(basename(createJobDir(validSpec(), root, now))).toBe('20261212_1430_tornado-spin_2');
});
