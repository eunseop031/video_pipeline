import { afterEach, beforeEach, expect, test } from 'vitest';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main, type CliDeps } from '../src/cli.js';
import { saveConfig } from '../src/config.js';
import { readMeta } from '../src/meta.js';
import { FakeGenerator, FakeTts, makeTestClip, scenesOf, validSpec } from './helpers/fixtures.js';

let home: string;
let work: string;
let out: string[];
let err: string[];
let gen: FakeGenerator;
let tts: FakeTts;
const savedEnv = { ...process.env };

function deps(over: Partial<CliDeps> = {}): Partial<CliDeps> {
  return {
    makeGenerator: () => gen,
    makeTts: () => tts,
    now: () => new Date(2026, 11, 12, 14, 30),
    stdout: (s) => out.push(s),
    stderr: (s) => err.push(s),
    probeTool: async (cmd) => `${cmd} 1.0`,
    cwd: () => work,
    ...over,
  };
}
const lastOut = () => JSON.parse(out[out.length - 1]);
const lastErr = () => JSON.parse(err[err.length - 1]);

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'vp-home-'));
  work = mkdtempSync(join(tmpdir(), 'vp-work-'));
  process.env.VIDEO_PIPELINE_HOME = home;
  delete process.env.GEMINI_API_KEY;
  out = []; err = [];
  gen = new FakeGenerator(undefined, (req) => makeTestClip(req.outFile));
  tts = new FakeTts();
});
afterEach(() => { process.env = { ...savedEnv }; });

function writeSpec(spec = validSpec({ durationSec: 30, scenes: scenesOf(2) })): string {
  const f = join(work, 'job.json');
  writeFileSync(f, JSON.stringify(spec));
  return f;
}

async function initJob(spec?: ReturnType<typeof validSpec>): Promise<string> {
  expect(await main(['init', '--spec', writeSpec(spec)], deps())).toBe(0);
  return lastOut().jobDir;
}

test('설정 없이 produce → 종료 코드 2, stderr에 video-setup, 생성기 호출 0회', async () => {
  const jobDir = await initJob();
  expect(await main(['produce', '--job', jobDir], deps())).toBe(2);
  expect(lastErr().message).toMatch(/video-setup/);
  expect(gen.calls).toHaveLength(0);
  expect(tts.calls).toHaveLength(0);
});

test('init: 잘못된 spec → 2, stderr JSON details에 모든 문제', async () => {
  const spec = validSpec({ durationSec: 30, scenes: scenesOf(4), sources: [] });
  expect(await main(['init', '--spec', writeSpec(spec)], deps())).toBe(2);
  expect(lastErr().error).toBe('SpecError');
  expect(lastErr().details.length).toBeGreaterThanOrEqual(2);
});

test('init: spec 파일이 없거나 JSON이 아니면 2', async () => {
  expect(await main(['init', '--spec', join(work, 'nope.json')], deps())).toBe(2);
  writeFileSync(join(work, 'bad.json'), '{');
  expect(await main(['init', '--spec', join(work, 'bad.json')], deps())).toBe(2);
});

test('init은 설정 없이도 동작하고, 작업 폴더를 cwd/output 아래 만들고 추정 비용을 준다', async () => {
  const jobDir = await initJob();
  expect(jobDir).toBe(join(work, 'output', '20261212_1430_tornado-spin'));
  expect(lastOut().estimate.totalUsd).toBeCloseTo(2.12);
  expect(readMeta(jobDir)).toMatchObject({ status: 'draft', estimatedCostUsd: 2.12 });
});

test('init → produce (Fake 엔진, 실제 ffmpeg) → 0, video.mp4 존재, status assembled', async () => {
  saveConfig({ geminiApiKey: 'k' });
  const jobDir = await initJob();
  expect(await main(['produce', '--job', jobDir], deps())).toBe(0);
  expect(lastOut()).toMatchObject({ status: 'assembled', video: join(jobDir, 'video.mp4') });
  expect(lastOut().actualCostUsd).toBeCloseTo(2.12);
  expect(existsSync(join(jobDir, 'video.mp4'))).toBe(true);
}, 180_000);

test('produce: 상한 초과 → 3, TTS·생성 0회; --allow-over-cap이면 생성 진행', async () => {
  saveConfig({ geminiApiKey: 'k', costCapUsd: 1 });
  const jobDir = await initJob();
  expect(await main(['produce', '--job', jobDir], deps())).toBe(3);
  expect(gen.calls).toHaveLength(0);
  expect(tts.calls).toHaveLength(0);
  expect(await main(['generate', '--job', jobDir, '--allow-over-cap'], deps())).toBe(0);
  expect(gen.calls).toHaveLength(2);
}, 60_000);

test('produce: 클립 실패 → 4, assemble 안 됨, 업로드 정보 없음', async () => {
  saveConfig({ geminiApiKey: 'k' });
  gen = new FakeGenerator(1, (req) => makeTestClip(req.outFile));
  const jobDir = await initJob();
  expect(await main(['produce', '--job', jobDir], deps())).toBe(4);
  expect(lastErr().error).toBe('ClipGenerationError');
  expect(existsSync(join(jobDir, 'video.mp4'))).toBe(false);
  const m = readMeta(jobDir);
  expect(m.status).toBe('failed');
  expect(m.youtube).toBeUndefined();
}, 60_000);

test('produce: 나레이션이 너무 길면 5, 영상 생성 0회', async () => {
  saveConfig({ geminiApiKey: 'k' });
  tts = new FakeTts('Kore', 1);
  const jobDir = await initJob();
  expect(await main(['produce', '--job', jobDir], deps())).toBe(5);
  expect(gen.calls).toHaveLength(0);
});

test('produce 재실행: assembled 상태면 아무것도 다시 하지 않음', async () => {
  saveConfig({ geminiApiKey: 'k' });
  const jobDir = await initJob();
  await main(['produce', '--job', jobDir], deps());
  gen = new FakeGenerator(); tts = new FakeTts();
  expect(await main(['produce', '--job', jobDir], deps())).toBe(0);
  expect(gen.calls).toHaveLength(0);
  expect(tts.calls).toHaveLength(0);
}, 180_000);

test('estimate는 이미 있는 클립을 빼고 계산', async () => {
  saveConfig({ geminiApiKey: 'k' });
  gen = new FakeGenerator(1, (req) => makeTestClip(req.outFile));
  const jobDir = await initJob();
  await main(['generate', '--job', jobDir], deps());
  expect(await main(['estimate', '--job', jobDir], deps())).toBe(0);
  expect(lastOut().clipsToGenerate).toBe(1);
}, 60_000);

test('doctor 출력에 API 키 값이 들어가지 않는다', async () => {
  saveConfig({ geminiApiKey: 'SECRET-KEY-123' });
  const { mkdirSync } = await import('node:fs');
  const ydir = join(home, 'yutu-ok'); mkdirSync(ydir);
  writeFileSync(join(ydir, 'client_secret.json'), '{}'); writeFileSync(join(ydir, 'youtube.token.json'), '{}');
  process.env.VIDEO_PIPELINE_YUTU_DIR = ydir;
  expect(await main(['doctor'], deps())).toBe(0);
  expect(out.join('')).not.toContain('SECRET-KEY-123');
  expect(lastOut()).toMatchObject({ ok: true, config: { exists: true, hasApiKey: true }, ffmpeg: 'ffmpeg 1.0', yutu: 'yutu 1.0' });
});

test('doctor: 도구가 없으면 null과 ok false', async () => {
  expect(await main(['doctor'], deps({ probeTool: async (c) => (c === 'yutu' ? null : `${c} 1`) }))).toBe(0);
  expect(lastOut()).toMatchObject({ ok: false, yutu: null, config: { exists: false, hasApiKey: false } });
});

test('config set: 점 표기 + 숫자 변환, 모르는 키는 2', async () => {
  expect(await main(['config', 'set', 'pricing.videoUsdPerSecond', '0.1'], deps())).toBe(0);
  expect(await main(['config', 'set-key'], deps({ readSecret: async () => 'abc' }))).toBe(0);
  const { loadConfig } = await import('../src/config.js');
  expect(loadConfig().pricing).toEqual({ videoUsdPerSecond: 0.1, ttsUsdPerScene: 0.01 });
  expect(out.join('')).not.toContain('abc');
  expect(await main(['config', 'set', 'nope', '1'], deps())).toBe(2);
});

test('record-upload → meta.youtube.privacy "private", url shorts, status uploaded', async () => {
  const jobDir = await initJob();
  expect(await main(['record-upload', '--job', jobDir, '--video-id', 'abc123', '--synthetic', 'true'], deps())).toBe(0);
  expect(lastOut().url).toBe('https://youtube.com/shorts/abc123');
  expect(readMeta(jobDir)).toMatchObject({ status: 'uploaded', youtube: { videoId: 'abc123', privacy: 'private', containsSyntheticMedia: true } });
});

test('알 수 없는 명령 → 2, 사용법 출력', async () => {
  expect(await main(['wat'], deps())).toBe(2);
  expect(err.join('')).toMatch(/사용법|usage/i);
});

test('--job 폴더에 meta.json이 없으면 2', async () => {
  expect(await main(['estimate', '--job', work], deps())).toBe(2);
});

test('doctor는 yutu 자격증명·토큰 파일 유무를 알려준다 (YUTU_HOME_DIR 기준)', async () => {
  const { mkdirSync } = await import('node:fs');
  const ydir = join(home, 'yutu');
  mkdirSync(ydir);
  writeFileSync(join(ydir, 'client_secret.json'), '{}');
  process.env.VIDEO_PIPELINE_YUTU_DIR = ydir;
  expect(await main(['doctor'], deps())).toBe(0);
  expect(lastOut().youtube).toEqual({ dir: ydir, clientSecret: true, token: false });
});

test('[C2] config set geminiApiKey <키>는 거부 (키가 명령 기록에 남음) → set-key 안내', async () => {
  expect(await main(['config', 'set', 'geminiApiKey', 'abc'], deps())).toBe(2);
  expect(lastErr().message).toMatch(/set-key/);
});

test('[C2] config set-key는 키를 입력으로 받아 저장하고 출력에 키를 쓰지 않는다', async () => {
  expect(await main(['config', 'set-key'], deps({ readSecret: async () => '  KEY-XYZ \n' }))).toBe(0);
  const { loadConfig } = await import('../src/config.js');
  expect(loadConfig().geminiApiKey).toBe('KEY-XYZ');
  expect(out.join('') + err.join('')).not.toContain('KEY-XYZ');
  expect(await main(['config', 'set-key'], deps({ readSecret: async () => '' }))).toBe(2);
});

test('[I3] config set costCapUsd abc / 0,07 은 2', async () => {
  expect(await main(['config', 'set', 'costCapUsd', 'abc'], deps())).toBe(2);
  expect(await main(['config', 'set', 'pricing.videoUsdPerSecond', '0,07'], deps())).toBe(2);
  expect(await main(['config', 'set', 'costCapUsd', '0'], deps())).toBe(2);
});

test('[I6] YouTube 자격증명·토큰이 없으면 doctor ok는 false', async () => {
  saveConfig({ geminiApiKey: 'k' });
  process.env.VIDEO_PIPELINE_YUTU_DIR = join(home, 'no-yutu');
  expect(await main(['doctor'], deps())).toBe(0);
  expect(lastOut().ok).toBe(false);
});

test('[C1] 다른 실행이 잠금을 잡고 있으면 produce는 6, 아무것도 호출하지 않음', async () => {
  saveConfig({ geminiApiKey: 'k' });
  const jobDir = await initJob();
  writeFileSync(join(jobDir, '.lock'), JSON.stringify({ pid: process.pid }));
  expect(await main(['produce', '--job', jobDir], deps())).toBe(6);
  expect(lastErr().error).toBe('JobLockedError');
  expect(tts.calls).toHaveLength(0);
  expect(gen.calls).toHaveLength(0);
});
