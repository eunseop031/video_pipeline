import { describe, expect, test } from 'vitest';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assemble, probe } from '../src/ffmpeg.js';
import { clipFileName } from '../src/generate.js';
import { readMeta, writeMeta } from '../src/meta.js';
import { synthesizeScenes } from '../src/narrate.js';
import { FfmpegError } from '../src/errors.js';
import { FakeTts, makeJob, makeTestClip, scenesOf, validSpec, type TestClipOptions } from './helpers/fixtures.js';

const FONT = process.platform === 'win32' ? 'Malgun Gothic' : 'Noto Sans CJK KR';

async function prepare(clips: TestClipOptions[], tts = new FakeTts()): Promise<string> {
  const n = clips.length;
  const spec = validSpec({ durationSec: (n * 15) as 15 | 30 | 45 | 60, scenes: scenesOf(n) });
  const dir = makeJob(spec, '테스트 작업 ');
  clips.forEach((c, i) => makeTestClip(join(dir, clipFileName(i)), c));
  await synthesizeScenes(dir, tts);
  const m = readMeta(dir);
  m.status = 'generated';
  m.clips = clips.map((_, i) => ({ index: i, file: clipFileName(i), model: 'fake', operationId: `op-${i}`, costUsd: 1.05 }));
  writeMeta(dir, m);
  return dir;
}

describe('assemble (실제 ffmpeg)', () => {
  test('정상 클립 2개 → 720x1280, 30초, 오디오 있음, status assembled, work/ 없음', async () => {
    const dir = await prepare([{}, {}]);
    expect(dir).toMatch(/테스트 작업 /);
    const m = await assemble(dir, { font: FONT });
    const p = await probe(join(dir, 'video.mp4'));
    expect([p.width, p.height]).toEqual([720, 1280]);
    expect(p.durationSec).toBeCloseTo(30, 0);
    expect(p.hasAudio).toBe(true);
    expect(m.status).toBe('assembled');
    expect(existsSync(join(dir, 'narration.wav'))).toBe(true);
    expect(readFileSync(join(dir, 'subtitles.srt'), 'utf8')).toMatch(/^1\n00:00:00,300 --> /);
    expect(existsSync(join(dir, 'work'))).toBe(false);
  }, 180_000);

  test('오디오 없음·1080x1920·8초·16초 클립이 섞여도 720x1280, 장면당 15초', async () => {
    const dir = await prepare([
      { withAudio: false },
      { width: 1080, height: 1920 },
      { durationSec: 8 },
      { durationSec: 16, width: 640, height: 360 },
    ]);
    await assemble(dir, { font: FONT });
    const p = await probe(join(dir, 'video.mp4'));
    expect([p.width, p.height]).toEqual([720, 1280]);
    expect(p.durationSec).toBeCloseTo(60, 0);
    expect(p.hasAudio).toBe(true);
  }, 300_000);

  test('tempo가 1보다 큰 장면이 있어도 narration.wav 길이는 정확히 장면수×15초', async () => {
    const len = [...scenesOf(2)[0].narration].length;
    const dir = await prepare([{}, {}], new FakeTts('Kore', 16 / len));
    expect(readMeta(dir).narration!.scenes[0].tempo).toBeGreaterThan(1);
    await assemble(dir, { font: FONT });
    expect((await probe(join(dir, 'narration.wav'))).durationSec).toBeCloseTo(30, 1);
  }, 180_000);

  test('손상된 클립이면 FfmpegError, meta status 그대로', async () => {
    const dir = await prepare([{}, {}]);
    writeFileSync(join(dir, clipFileName(1)), 'not a video');
    await expect(assemble(dir, { font: FONT })).rejects.toThrow(FfmpegError);
    expect(readMeta(dir).status).toBe('generated');
  }, 180_000);

  test('클립이나 나레이션이 없으면 ffmpeg 전에 오류', async () => {
    const dir = makeJob(validSpec({ durationSec: 15, scenes: scenesOf(1) }));
    await expect(assemble(dir, { font: FONT })).rejects.toThrow(/클립|나레이션/);
  });
});
