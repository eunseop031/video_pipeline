import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FfmpegError, PipelineError } from './errors.js';
import { clipFileName } from './generate.js';
import { CLIP_SECONDS } from './job.js';
import { readMeta, writeMeta, type Meta } from './meta.js';
import { LEAD_IN_SEC, sceneWavFile } from './narrate.js';
import { buildSrt } from './srt.js';

export interface ProbeResult {
  durationSec: number;
  width: number;
  height: number;
  hasAudio: boolean;
}

function run(cmd: string, args: string[], cwd?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd, windowsHide: true });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('error', (e) => reject(new FfmpegError(`${cmd} 실행 실패: ${e.message} (설치·PATH 확인)`)));
    p.on('close', (code) => {
      if (code === 0) resolve(out);
      else reject(new FfmpegError(`${cmd} 실패 (종료 코드 ${code})`, err.trim().split(/\r?\n/).slice(-20).join('\n')));
    });
  });
}

export async function probe(file: string): Promise<ProbeResult> {
  const out = await run('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,width,height:format=duration', '-of', 'json', file]);
  const j = JSON.parse(out) as { streams?: { codec_type: string; width?: number; height?: number }[]; format?: { duration?: string } };
  const v = j.streams?.find((s) => s.codec_type === 'video');
  return {
    durationSec: Number(j.format?.duration ?? 0),
    width: v?.width ?? 0,
    height: v?.height ?? 0,
    hasAudio: !!j.streams?.some((s) => s.codec_type === 'audio'),
  };
}

/** cwd 기준 상대경로만 넘긴다 (Windows 드라이브 콜론·한글·공백이 필터 인자에 들어가지 않게) */
export function runFfmpeg(args: string[], cwd: string): Promise<void> {
  return run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], cwd).then(() => undefined);
}

export interface AssembleOptions {
  font: string;
  bgVolume?: number;
}

const W = 720;
const H = 1280;
const D = CLIP_SECONDS;
const work = (i: number) => `work/${String(i + 1).padStart(2, '0')}.mp4`;

async function normalizeClip(jobDir: string, i: number): Promise<void> {
  const src = clipFileName(i);
  let info: ProbeResult;
  try {
    info = await probe(join(jobDir, src));
  } catch (e) {
    throw new FfmpegError(`${i + 1}번째 클립을 읽을 수 없습니다 (${src})`, e instanceof FfmpegError ? e.details : String(e));
  }
  const args = ['-i', src];
  let audioIn = '0:a';
  if (!info.hasAudio) {
    args.push('-f', 'lavfi', '-t', String(D), '-i', 'anullsrc=r=48000:cl=stereo');
    audioIn = '1:a';
  }
  const filter =
    `[0:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},fps=30,setsar=1,` +
    `tpad=stop_mode=clone:stop_duration=${D},trim=duration=${D},setpts=PTS-STARTPTS[v];` +
    `[${audioIn}]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,apad,atrim=duration=${D},asetpts=PTS-STARTPTS[a]`;
  args.push('-filter_complex', filter, '-map', '[v]', '-map', '[a]',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-ar', '48000', '-ac', '2', '-t', String(D), work(i));
  await runFfmpeg(args, jobDir);
}

async function buildNarrationTrack(jobDir: string, meta: Meta): Promise<void> {
  const scenes = meta.narration!.scenes;
  const args: string[] = [];
  const parts: string[] = [];
  scenes.forEach((s, i) => {
    args.push('-i', sceneWavFile(s.index));
    const tempo = s.tempo > 1 ? `atempo=${s.tempo.toFixed(4)},` : '';
    parts.push(`[${i}:a]${tempo}adelay=${Math.round(LEAD_IN_SEC * 1000)}:all=1,apad,atrim=duration=${D},asetpts=PTS-STARTPTS[n${i}]`);
  });
  const filter = `${parts.join(';')};${scenes.map((_, i) => `[n${i}]`).join('')}concat=n=${scenes.length}:v=0:a=1[out]`;
  args.push('-filter_complex', filter, '-map', '[out]', '-ar', '48000', '-ac', '1', 'narration.wav');
  await runFfmpeg(args, jobDir);
}

function escapeStyle(font: string): string {
  return font.replace(/[\\',:;=\[\]]/g, '');
}

/** 클립 정규화 → 나레이션 트랙 → 자막 → 이어붙이기·오디오 합성·자막 번인 */
export async function assemble(jobDir: string, opts: AssembleOptions): Promise<Meta> {
  const meta = readMeta(jobDir);
  const n = meta.spec.scenes.length;
  const missing = meta.spec.scenes.map((_, i) => clipFileName(i)).filter((f) => !existsSync(join(jobDir, f)));
  if (missing.length > 0) throw new PipelineError(`클립이 없습니다: ${missing.join(', ')}. generate를 먼저 실행하세요.`);
  if (!meta.narration || meta.narration.scenes.length !== n) {
    throw new PipelineError('나레이션이 없습니다. narrate를 먼저 실행하세요.');
  }

  rmSync(join(jobDir, 'work'), { recursive: true, force: true });
  mkdirSync(join(jobDir, 'work'), { recursive: true });
  try {
    for (let i = 0; i < n; i++) await normalizeClip(jobDir, i);
    await buildNarrationTrack(jobDir, meta);

    writeFileSync(
      join(jobDir, 'subtitles.srt'),
      buildSrt(meta.narration.scenes.map((s) => ({
        text: meta.spec.scenes[s.index].narration,
        startSec: s.index * D + LEAD_IN_SEC,
        durationSec: s.durationSec,
      }))),
      'utf8',
    );

    const bg = opts.bgVolume ?? 0.15;
    const style = `FontName=${escapeStyle(opts.font)},FontSize=14,Bold=1,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,BorderStyle=1,Outline=2,Shadow=0,Alignment=2,MarginV=60`;
    const args: string[] = [];
    for (let i = 0; i < n; i++) args.push('-i', work(i));
    args.push('-i', 'narration.wav');
    const concatIn = Array.from({ length: n }, (_, i) => `[${i}:v][${i}:a]`).join('');
    const filter =
      `${concatIn}concat=n=${n}:v=1:a=1[cv][ca];` +
      `[ca]volume=${bg}[bg];` +
      `[${n}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[nar];` +
      `[bg][nar]amix=inputs=2:duration=first:normalize=0[a];` +
      `[cv]subtitles=subtitles.srt:force_style='${style}'[v]`;
    args.push('-filter_complex', filter, '-map', '[v]', '-map', '[a]',
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', 'video.mp4');
    await runFfmpeg(args, jobDir);
  } finally {
    rmSync(join(jobDir, 'work'), { recursive: true, force: true });
  }

  meta.status = 'assembled';
  writeMeta(jobDir, meta);
  return meta;
}
