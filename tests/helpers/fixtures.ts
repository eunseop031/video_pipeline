import type { DurationSec, JobSpec, Scene } from '../../src/job.js';

const ROLES = ['intro', 'principle', 'analogy', 'conclusion'] as const;

export function scenesOf(n: number): Scene[] {
  return Array.from({ length: n }, (_, i) => ({
    role: n === 1 ? 'hook' : ROLES[Math.min(i, ROLES.length - 1)],
    description: `장면 ${i + 1} 설명`,
    narration: `토네이도는 따뜻한 공기와 차가운 공기가 만나 생깁니다. 장면 ${i + 1}입니다.`,
    prompt: `Wide shot of a tornado over plains, scene ${i + 1}`,
  }));
}

export function validSpec(overrides: Partial<JobSpec> = {}): JobSpec {
  const durationSec: DurationSec = overrides.durationSec ?? 60;
  return {
    topic: '토네이도는 왜 회오리 모양으로 돌까',
    topicSource: 'manual',
    slug: 'tornado-spin',
    durationSec,
    hook: '토네이도는 왜 회오리 모양으로 돌까?',
    conclusion: '바람의 방향과 속도 차이가 공기를 회전시키기 때문입니다.',
    stylePrompt: 'Cinematic documentary style, natural lighting, vertical 9:16 framing.',
    scenes: scenesOf(durationSec / 15),
    title: '토네이도는 왜 회오리 모양으로 돌까?',
    description: '토네이도가 회전하는 이유를 짧게 정리했습니다.',
    hashtags: ['#shorts', '#과학', '#토네이도'],
    sources: [{ url: 'https://www.weather.gov/safety/tornado', title: 'NWS Tornado', claim: '윈드시어' }],
    ...overrides,
  };
}

import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ClipRequest, ClipResult, VideoGenerator } from '../../src/generator/types.js';
import { createJobDir } from '../../src/job.js';
import { initMeta, writeMeta } from '../../src/meta.js';

export class FakeGenerator implements VideoGenerator {
  readonly model = 'fake-video';
  calls: ClipRequest[] = [];
  constructor(private failAt?: number, private writeClip?: (req: ClipRequest, index: number) => Promise<void> | void) {}
  async generateClip(req: ClipRequest): Promise<ClipResult> {
    const index = this.calls.length;
    this.calls.push(req);
    if (this.failAt === index) {
      writeFileSync(req.outFile, 'partial');
      throw new Error('safety filter blocked');
    }
    if (this.writeClip) await this.writeClip(req, index);
    else writeFileSync(req.outFile, 'fake mp4');
    return { operationId: `op-${index}` };
  }
}

/** 임시 output 루트 아래 draft 상태 작업 폴더를 만든다 */
export function makeJob(spec = validSpec(), rootPrefix = 'vp-run-'): string {
  const root = mkdtempSync(join(tmpdir(), rootPrefix));
  const dir = createJobDir(spec, root, new Date(2026, 11, 12, 14, 30));
  writeMeta(dir, initMeta(spec, new Date()));
  return dir;
}

import type { TtsEngine } from '../../src/tts/types.js';
import { pcmToWav } from '../../src/wav.js';

/** 글자 하나당 secPerChar초 무음 WAV를 돌려주는 가짜 TTS */
export class FakeTts implements TtsEngine {
  readonly model = 'fake-tts';
  calls: { text: string; voice: string }[] = [];
  constructor(readonly voice = 'Kore', private secPerChar = 0.15) {}
  async synthesize(text: string): Promise<Buffer> {
    this.calls.push({ text, voice: this.voice });
    const samples = Math.round([...text].length * this.secPerChar * 24000);
    return pcmToWav(Buffer.alloc(samples * 2));
  }
}

import { execFileSync } from 'node:child_process';

export interface TestClipOptions { width?: number; height?: number; durationSec?: number; withAudio?: boolean }

/** ffmpeg lavfi로 테스트용 클립을 만든다 (testsrc2 영상 + 선택적 사인파 오디오) */
export function makeTestClip(file: string, o: TestClipOptions = {}): void {
  const { width = 360, height = 640, durationSec = 15, withAudio = true } = o;
  const args = ['-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', `testsrc2=size=${width}x${height}:rate=24:duration=${durationSec}`];
  if (withAudio) args.push('-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=44100:duration=${durationSec}`);
  args.push('-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p');
  if (withAudio) args.push('-c:a', 'aac');
  args.push(file);
  execFileSync('ffmpeg', args);
}
