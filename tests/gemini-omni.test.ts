import { expect, test } from 'vitest';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GeminiOmniGenerator, type InteractionsClient } from '../src/generator/gemini-omni.js';

const req = (dir: string) => ({ prompt: 'p', durationSec: 15, aspectRatio: '9:16' as const, resolution: '720p' as const, outFile: join(dir, '01.mp4') });

function client(states: any[]): InteractionsClient & { created: any[] } {
  const created: any[] = [];
  let n = 0;
  return {
    created,
    interactions: {
      create: async (params: any) => { created.push(params); return { id: 'int-1', status: 'in_progress' } as any; },
      get: async () => states[Math.min(n++, states.length - 1)],
    },
  };
}

test('15초·9:16·720p 영상을 백그라운드로 요청하고 완료되면 mp4를 저장한다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vp-omni-'));
  const data = Buffer.from('MP4DATA').toString('base64');
  const c = client([{ id: 'int-1', status: 'in_progress' }, { id: 'int-1', status: 'completed', output_video: { type: 'video', data } }]);
  const gen = new GeminiOmniGenerator('k', 'gemini-omni-1.2-flash', { client: c, pollMs: 1 });
  const res = await gen.generateClip(req(dir));
  expect(res.operationId).toBe('int-1');
  expect(c.created[0]).toMatchObject({
    model: 'gemini-omni-1.2-flash', input: 'p', background: true,
    response_format: { type: 'video', duration: '15s', aspect_ratio: '9:16', resolution: '720p' },
  });
  expect(readFileSync(join(dir, '01.mp4'), 'utf8')).toBe('MP4DATA');
});

test('status failed면 오류 메시지를 담아 throw', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vp-omni-'));
  const c = client([{ id: 'int-1', status: 'failed', error: { message: 'blocked by safety' } }]);
  const gen = new GeminiOmniGenerator('k', 'm', { client: c, pollMs: 1 });
  await expect(gen.generateClip(req(dir))).rejects.toThrow(/failed.*blocked by safety/);
});

test('완료됐는데 영상 데이터가 없으면 throw', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vp-omni-'));
  const c = client([{ id: 'int-1', status: 'completed' }]);
  await expect(new GeminiOmniGenerator('k', 'm', { client: c, pollMs: 1 }).generateClip(req(dir))).rejects.toThrow(/영상 데이터/);
});

test('제한 시간이 지나면 throw', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vp-omni-'));
  const c = client([{ id: 'int-1', status: 'in_progress' }]);
  await expect(new GeminiOmniGenerator('k', 'm', { client: c, pollMs: 1, timeoutMs: 20 }).generateClip(req(dir))).rejects.toThrow(/아직 끝나지 않았/);
});

test('[C1] onStarted로 interaction id를 즉시 알리고, resumeOperationId가 있으면 create 없이 get으로 회수', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vp-omni-'));
  const data = Buffer.from('X').toString('base64');
  const c = client([{ id: 'int-9', status: 'completed', output_video: { type: 'video', data } }]);
  const gen = new GeminiOmniGenerator('k', 'm', { client: c, pollMs: 1 });
  const started: string[] = [];
  const res = await gen.generateClip(req(dir), { resumeOperationId: 'int-9', onStarted: (id) => started.push(id) });
  expect(c.created).toHaveLength(0);
  expect(res.operationId).toBe('int-9');
  const c2 = client([{ id: 'int-1', status: 'completed', output_video: { type: 'video', data } }]);
  await new GeminiOmniGenerator('k', 'm', { client: c2, pollMs: 1 }).generateClip(req(dir), { onStarted: (id) => started.push(id) });
  expect(started).toEqual(['int-1']);
});

test('[C1] 시간 초과는 ClipStillRunningError (서버 작업이 아직 돌 수 있음)', async () => {
  const { ClipStillRunningError } = await import('../src/generator/types.js');
  const dir = mkdtempSync(join(tmpdir(), 'vp-omni-'));
  const c = client([{ id: 'int-1', status: 'in_progress' }]);
  await expect(new GeminiOmniGenerator('k', 'm', { client: c, pollMs: 1, timeoutMs: 5 }).generateClip(req(dir))).rejects.toBeInstanceOf(ClipStillRunningError);
});

test('[I5] 영상은 inline 전달을 명시해 요청한다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vp-omni-'));
  const c = client([{ id: 'int-1', status: 'completed', output_video: { type: 'video', data: 'eA==' } }]);
  await new GeminiOmniGenerator('k', 'm', { client: c, pollMs: 1 }).generateClip(req(dir));
  expect((c.created[0].response_format as any).delivery).toBe('inline');
});
