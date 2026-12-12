import { expect, test } from 'vitest';
import { buildSrt, splitCues, MAX_LINE_CHARS } from '../src/srt.js';

test('문장 끝에서 먼저 자르고, 16자 넘으면 어절 경계에서 자른다', () => {
  expect(MAX_LINE_CHARS).toBe(16);
  expect(splitCues('토네이도는 따뜻한 공기와 차가운 공기가 만나 생깁니다. 회전은 바람 차이에서 옵니다.'))
    .toEqual(['토네이도는 따뜻한 공기와', '차가운 공기가 만나 생깁니다.', '회전은 바람 차이에서 옵니다.']);
});

test('짧은 문장 두 개는 각각 큐가 된다', () => {
  expect(splitCues('짧아요. 또 짧아요!')).toEqual(['짧아요.', '또 짧아요!']);
});

test('공백 없는 16자 초과 단어는 강제로 자른다', () => {
  expect(splitCues('가'.repeat(20))).toEqual(['가'.repeat(16), '가'.repeat(4)]);
});

test('줄바꿈·연속 공백은 하나의 공백으로', () => {
  expect(splitCues('하나\n  둘')).toEqual(['하나 둘']);
});

function parse(srt: string) {
  const t = (s: string) => { const [h, m, rest] = s.split(':'); const [sec, ms] = rest.split(','); return +h * 3600 + +m * 60 + +sec + +ms / 1000; };
  return srt.trim().split(/\n\n/).map((b) => { const [n, times, text] = b.split('\n'); const [a, z] = times.split(' --> ').map(t); return { n: +n, a, z, text }; });
}

test('큐는 장면 구간 안에 있고 겹치지 않으며, 마지막 큐가 장면 끝에 정확히 끝난다', () => {
  const scenes = [
    { text: '토네이도는 따뜻한 공기와 차가운 공기가 만나 생깁니다. 회전은 바람 차이에서 옵니다.', startSec: 0.3, durationSec: 9.2 },
    { text: '그래서 회오리 모양이 됩니다.', startSec: 15.3, durationSec: 3.1 },
  ];
  const cues = parse(buildSrt(scenes));
  expect(cues.map((c) => c.n)).toEqual([1, 2, 3, 4]);
  expect(cues[0].a).toBeCloseTo(0.3, 3);
  expect(cues[2].z).toBeCloseTo(9.5, 3);
  expect(cues[3].a).toBeCloseTo(15.3, 3);
  expect(cues[3].z).toBeCloseTo(18.4, 3);
  for (let i = 1; i < cues.length; i++) expect(cues[i].a).toBeGreaterThanOrEqual(cues[i - 1].z - 1e-9);
});

test('SRT 형식: 1부터 번호, 00:00:15,300 --> 형식 타임코드', () => {
  expect(buildSrt([{ text: '가나다', startSec: 15.3, durationSec: 2 }])).toBe('1\n00:00:15,300 --> 00:00:17,300\n가나다\n');
});

test('1시간 넘는 타임코드도 형식 유지', () => {
  expect(buildSrt([{ text: '가', startSec: 3661.5, durationSec: 1 }])).toContain('01:01:01,500 --> 01:01:02,500');
});
