import { afterEach, beforeEach, expect, test } from 'vitest';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { main, type CliDeps } from '../src/cli.js';
import { readMeta, writeMeta } from '../src/meta.js';
import { homeRelative, insertArgs, resolveYutu, uploadInputOf, type YutuRunner } from '../src/youtube.js';
import { makeJob, validSpec } from './helpers/fixtures.js';

let out: string[];
let err: string[];
let calls: { args: string[]; cwd: string; env: NodeJS.ProcessEnv }[];
const savedEnv = { ...process.env };

const okInsert = (id = 'Abc_123-xyz') =>
  JSON.stringify({ id, status: { privacyStatus: 'private', containsSyntheticMedia: true } });

function fakeYutu(...results: { code?: number; stdout?: string; stderr?: string }[]): YutuRunner {
  return async (args, opts) => {
    calls.push({ args, ...opts });
    const r = results[Math.min(calls.length - 1, results.length - 1)];
    return { code: r.code ?? 0, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
  };
}

function deps(home: string, runYutu: YutuRunner, over: Partial<CliDeps> = {}): Partial<CliDeps> {
  return {
    now: () => new Date(2026, 11, 12, 14, 30),
    stdout: (s) => out.push(s),
    stderr: (s) => err.push(s),
    cwd: () => home,
    home: () => home,
    runYutu,
    ...over,
  };
}
const lastOut = () => JSON.parse(out[out.length - 1]);
const lastErr = () => JSON.parse(err[err.length - 1]);
const flag = (args: string[], name: string) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);

/** 홈(tmp) 아래에 assembled 상태 작업 폴더와 video.mp4를 만든다 */
function assembledJob(spec = validSpec()): { home: string; jobDir: string } {
  const jobDir = makeJob(spec);
  const home = dirname(dirname(jobDir)); // tmpdir
  const m = readMeta(jobDir);
  m.status = 'assembled';
  writeMeta(jobDir, m);
  writeFileSync(join(jobDir, 'video.mp4'), 'fake mp4');
  return { home, jobDir };
}

beforeEach(() => {
  out = []; err = []; calls = [];
  process.env.VIDEO_PIPELINE_YUTU_DIR = join(tmpdir(), 'yutu-creds');
});
afterEach(() => { process.env = { ...savedEnv }; });

test('insertArgs: 항상 비공개·AI 생성 표시·확인 생략, 태그는 # 없이', () => {
  const args = insertArgs(uploadInputOf(validSpec(), '/h/v.mp4'), 'out/v.mp4');
  expect(args.slice(0, 2)).toEqual(['video', 'insert']);
  expect(flag(args, 'file')).toBe('out/v.mp4');
  expect(flag(args, 'privacy')).toBe('private');
  expect(flag(args, 'containsSyntheticMedia')).toBe('true');
  expect(flag(args, 'categoryId')).toBe('28');
  expect(flag(args, 'notifySubscribers')).toBe('false');
  expect(flag(args, 'tags')).toBe('shorts,과학,토네이도');
  expect(flag(args, 'description')).toBe('토네이도가 회전하는 이유를 짧게 정리했습니다.\n\n#shorts #과학 #토네이도');
  expect(args).toContain('--yes');
});

test('insertArgs: 따옴표·쉼표가 든 태그는 정리하고, 빈 태그 목록은 거부', () => {
  const input = { file: '', title: 't', description: 'd', tags: ['a,b', '"c"', ' '] };
  expect(flag(insertArgs(input, 'v.mp4'), 'tags')).toBe('a b,c');
  expect(() => insertArgs({ ...input, tags: ['#'.slice(1)] }, 'v.mp4')).toThrow(/태그/);
});

test('homeRelative: 홈 아래는 / 구분 상대 경로, 밖이면 거부', () => {
  const home = join(tmpdir(), 'h');
  expect(homeRelative(join(home, 'a', 'b.mp4'), home)).toBe('a/b.mp4');
  expect(() => homeRelative(join(tmpdir(), 'other', 'b.mp4'), home)).toThrow(/홈 폴더/);
  expect(() => homeRelative(home, home)).toThrow(/홈 폴더/);
});

test('resolveYutu: Windows npm 설치본은 .cmd 대신 node + bin/yutu로 실행', () => {
  const prefix = mkdtempSync(join(tmpdir(), 'npm-'));
  writeFileSync(join(prefix, 'yutu.cmd'), '');
  const js = join(prefix, 'node_modules', '@eat-pray-ai', 'yutu', 'bin', 'yutu');
  mkdirSync(dirname(js), { recursive: true });
  writeFileSync(js, '');
  expect(resolveYutu({ PATH: prefix }, 'win32')).toEqual([process.execPath, js]);
  writeFileSync(join(prefix, 'yutu.exe'), '');
  expect(resolveYutu({ PATH: prefix }, 'win32')).toEqual([join(prefix, 'yutu.exe')]);
  expect(resolveYutu({ PATH: '' }, 'win32')).toBeNull();
  expect(resolveYutu({}, 'linux')).toEqual(['yutu']);
});

test('upload: 업로드 → meta.json 기록, yutu는 홈에서 YUTU_ROOT=홈으로 실행', async () => {
  const { home, jobDir } = assembledJob();
  expect(await main(['upload', '--job', jobDir], deps(home, fakeYutu({ stdout: okInsert() })))).toBe(0);
  expect(lastOut()).toMatchObject({ videoId: 'Abc_123-xyz', url: 'https://youtube.com/shorts/Abc_123-xyz', privacy: 'private' });
  expect(calls).toHaveLength(1);
  expect(calls[0].cwd).toBe(home);
  expect(calls[0].env.YUTU_ROOT).toBe(home);
  expect(calls[0].env.YUTU_CREDENTIAL).toBe(join(tmpdir(), 'yutu-creds', 'client_secret.json'));
  expect(flag(calls[0].args, 'file')).not.toMatch(/^([A-Za-z]:|\/)/);
  expect(flag(calls[0].args, 'file')).toMatch(/video\.mp4$/);
  const m = readMeta(jobDir);
  expect(m.status).toBe('uploaded');
  expect(m.youtube).toMatchObject({ videoId: 'Abc_123-xyz', privacy: 'private', containsSyntheticMedia: true });
});

test('upload: 이미 업로드된 작업은 다시 올리지 않는다 (종료 2, yutu 호출 0회)', async () => {
  const { home, jobDir } = assembledJob();
  await main(['upload', '--job', jobDir], deps(home, fakeYutu({ stdout: okInsert() })));
  calls = [];
  expect(await main(['upload', '--job', jobDir], deps(home, fakeYutu({ stdout: okInsert('other') })))).toBe(2);
  expect(lastErr().message).toMatch(/이미 업로드/);
  expect(calls).toHaveLength(0);
});

test('upload: 완성 전(draft)이면 2', async () => {
  const jobDir = makeJob();
  const home = dirname(dirname(jobDir));
  expect(await main(['upload', '--job', jobDir], deps(home, fakeYutu({ stdout: okInsert() })))).toBe(2);
  expect(calls).toHaveLength(0);
});

test('upload: yutu 실패 → 종료 7, 메시지 전달, meta는 그대로', async () => {
  const { home, jobDir } = assembledJob();
  const run = fakeYutu({ code: 1, stderr: 'Error: quotaExceeded' });
  expect(await main(['upload', '--job', jobDir], deps(home, run))).toBe(7);
  expect(lastErr().message).toMatch(/quotaExceeded/);
  expect(readMeta(jobDir).status).toBe('assembled');
});

test('upload: 응답에 ID가 없으면 종료 7', async () => {
  const { home, jobDir } = assembledJob();
  expect(await main(['upload', '--job', jobDir], deps(home, fakeYutu({ stdout: 'done' })))).toBe(7);
  expect(readMeta(jobDir).status).toBe('assembled');
});

test('upload: 작업 폴더가 홈 밖이면 2, yutu 호출 0회', async () => {
  const { jobDir } = assembledJob();
  const home = join(tmpdir(), 'not-the-parent');
  expect(await main(['upload', '--job', jobDir], deps(home, fakeYutu({ stdout: okInsert() })))).toBe(2);
  expect(calls).toHaveLength(0);
});

test('upload-test: 비공개 업로드 후 같은 ID를 삭제', async () => {
  const home = mkdtempSync(join(tmpdir(), 'vp-h-'));
  writeFileSync(join(home, 't.mp4'), 'x');
  const run = fakeYutu({ stdout: okInsert('T1') }, { stdout: 'Video T1 deleted' });
  expect(await main(['upload-test', '--file', 't.mp4'], deps(home, run))).toBe(0);
  expect(lastOut()).toMatchObject({ videoId: 'T1', deleted: true, privacy: 'private' });
  expect(calls.map((c) => c.args.slice(0, 2))).toEqual([['video', 'insert'], ['video', 'delete']]);
  expect(calls[1].args).toEqual(['video', 'delete', '--ids=T1', '--yes']);
});

test('upload-test: 삭제 실패 → 종료 7, details에 영상 ID', async () => {
  const home = mkdtempSync(join(tmpdir(), 'vp-h-'));
  writeFileSync(join(home, 't.mp4'), 'x');
  const run = fakeYutu({ stdout: okInsert('T2') }, { code: 1, stderr: 'forbidden' });
  expect(await main(['upload-test', '--file', 't.mp4'], deps(home, run))).toBe(7);
  expect(lastErr().details.videoId).toBe('T2');
});
