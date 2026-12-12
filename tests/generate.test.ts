import { expect, test } from 'vitest';
import { existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import { generateClips } from '../src/generate.js';
import { buildClipPrompt } from '../src/job.js';
import { readMeta } from '../src/meta.js';
import { ClipGenerationError, CostCapError } from '../src/errors.js';
import { FakeGenerator, makeJob, validSpec } from './helpers/fixtures.js';

const opts = { pricing: { videoUsdPerSecond: 0.07, ttsUsdPerScene: 0.01 }, capUsd: 10 };

test('장면 수만큼 순서대로 clips/01.mp4.. 생성, meta에 operationId·비용 기록, status generated', async () => {
  const dir = makeJob();
  const fake = new FakeGenerator();
  const meta = await generateClips(dir, fake, opts);
  expect(fake.calls.map((c) => basename(c.outFile))).toEqual(['01.mp4', '02.mp4', '03.mp4', '04.mp4']);
  expect(fake.calls.every((c) => c.aspectRatio === '9:16' && c.resolution === '720p' && c.durationSec === 15)).toBe(true);
  expect(meta.status).toBe('generated');
  expect(meta.actualCostUsd).toBeCloseTo(4.2);
  expect(meta.clips.map((c) => c.operationId)).toEqual(['op-0', 'op-1', 'op-2', 'op-3']);
  expect(meta.clips[0]).toMatchObject({ index: 0, file: 'clips/01.mp4', model: 'fake-video', costUsd: 1.05 });
  expect(readMeta(dir).status).toBe('generated');
});

test('3번째에서 실패하면 즉시 중단, 재시도 없음, 1·2번 보존, status failed, ClipGenerationError', async () => {
  const dir = makeJob();
  const fake = new FakeGenerator(2);
  await expect(generateClips(dir, fake, opts)).rejects.toThrow(ClipGenerationError);
  expect(fake.calls).toHaveLength(3);
  expect(existsSync(join(dir, 'clips', '01.mp4'))).toBe(true);
  expect(existsSync(join(dir, 'clips', '02.mp4'))).toBe(true);
  expect(existsSync(join(dir, 'clips', '03.mp4'))).toBe(false);
  const m = readMeta(dir);
  expect(m.status).toBe('failed');
  expect(m.failure?.index).toBe(2);
  expect(m.failure?.message).toMatch(/safety filter/);
  expect(m.clips).toHaveLength(2);
  expect(m.actualCostUsd).toBeCloseTo(2.1);
});

test('상한 초과 추정이면 생성기를 한 번도 부르지 않고 CostCapError', async () => {
  const dir = makeJob();
  const fake = new FakeGenerator();
  await expect(generateClips(dir, fake, { ...opts, capUsd: 3 })).rejects.toThrow(CostCapError);
  expect(fake.calls).toHaveLength(0);
  expect(readMeta(dir).status).toBe('draft');
});

test('allowOverCap이면 상한 초과여도 진행', async () => {
  const dir = makeJob();
  const meta = await generateClips(dir, new FakeGenerator(), { ...opts, capUsd: 3, allowOverCap: true });
  expect(meta.status).toBe('generated');
});

test('재실행 시 이미 있는 클립은 건너뛰고 비용을 다시 더하지 않는다', async () => {
  const dir = makeJob();
  await expect(generateClips(dir, new FakeGenerator(2), opts)).rejects.toThrow();
  const fake2 = new FakeGenerator();
  const m = await generateClips(dir, fake2, opts);
  expect(fake2.calls.map((c) => basename(c.outFile))).toEqual(['03.mp4', '04.mp4']);
  expect(m.actualCostUsd).toBeCloseTo(4.2);
  expect(m.failure).toBeUndefined();
  expect(m.clips.map((c) => c.index)).toEqual([0, 1, 2, 3]);
});

test('meta에 기록됐지만 파일이 지워진 클립은 다시 만든다', async () => {
  const dir = makeJob();
  await generateClips(dir, new FakeGenerator(), opts);
  const { rmSync } = await import('node:fs');
  rmSync(join(dir, 'clips', '02.mp4'));
  const { writeMeta } = await import('../src/meta.js');
  const m0 = readMeta(dir); m0.status = 'failed'; writeMeta(dir, m0);
  const fake = new FakeGenerator();
  const m = await generateClips(dir, fake, opts);
  expect(fake.calls.map((c) => basename(c.outFile))).toEqual(['02.mp4']);
  expect(m.clips).toHaveLength(4);
});

test('이미 generated 이후 단계면 생성기를 부르지 않는다', async () => {
  const dir = makeJob();
  await generateClips(dir, new FakeGenerator(), opts);
  const fake = new FakeGenerator();
  await generateClips(dir, fake, opts);
  expect(fake.calls).toHaveLength(0);
});

test('각 요청 프롬프트는 buildClipPrompt 결과와 같다', async () => {
  const spec = validSpec();
  const dir = makeJob(spec);
  const fake = new FakeGenerator();
  await generateClips(dir, fake, opts);
  expect(fake.calls.map((c) => c.prompt)).toEqual(spec.scenes.map((_, i) => buildClipPrompt(spec, i)));
});

test('narrated 상태(나레이션 먼저 만든 경우)에서도 클립을 생성한다', async () => {
  const dir = makeJob();
  const { writeMeta } = await import('../src/meta.js');
  const m0 = readMeta(dir); m0.status = 'narrated'; writeMeta(dir, m0);
  const fake = new FakeGenerator();
  const m = await generateClips(dir, fake, opts);
  expect(fake.calls).toHaveLength(4);
  expect(m.status).toBe('generated');
});

class ResumableFake extends FakeGenerator {
  resumed: (string | undefined)[] = [];
  constructor(private crashAt?: number) { super(); }
  override async generateClip(req: any, hooks?: any) {
    this.resumed.push(hooks?.resumeOperationId);
    const i = this.calls.length;
    if (!hooks?.resumeOperationId) hooks?.onStarted?.(`op-new-${i}`);
    if (this.crashAt === i) { this.calls.push(req); throw Object.assign(new Error('killed'), { simulateCrash: true }); }
    return super.generateClip(req);
  }
}

test('[C1] create 직후 중단돼도 meta.pending에 id가 남고, 재실행 시 그 id로 회수(새 create 없음)', async () => {
  const dir = makeJob();
  const { ClipStillRunningError } = await import('../src/generator/types.js');
  const crash = new (class extends FakeGenerator {
    override async generateClip(req: any, hooks?: any) {
      if (this.calls.length === 1) { hooks?.onStarted?.('op-pending-1'); this.calls.push(req); throw new ClipStillRunningError('op-pending-1'); }
      hooks?.onStarted?.(`op-${this.calls.length}`);
      return super.generateClip(req);
    }
  })();
  await expect(generateClips(dir, crash, opts)).rejects.toThrow();
  const m = readMeta(dir);
  expect(m.pending).toEqual(expect.objectContaining({ index: 1, operationId: 'op-pending-1' }));
  const again = new ResumableFake();
  const m2 = await generateClips(dir, again, opts);
  expect(again.resumed).toEqual(['op-pending-1', undefined, undefined]);
  expect(m2.pending).toBeUndefined();
  expect(m2.status).toBe('generated');
});

test('[C1] 일반 실패면 pending은 지워진다', async () => {
  const dir = makeJob();
  await expect(generateClips(dir, new FakeGenerator(0), opts)).rejects.toThrow();
  expect(readMeta(dir).pending).toBeUndefined();
});
