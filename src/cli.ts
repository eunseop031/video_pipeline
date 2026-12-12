import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { DEFAULT_CONFIG, loadConfig, saveConfig, type PipelineConfig } from './config.js';
import { estimateCost } from './cost.js';
import { doctor, probeTool } from './doctor.js';
import { ConfigError, CostCapError, PipelineError, SpecError } from './errors.js';
import { withJobLock } from './lock.js';
import { readSecret } from './secret.js';
import { assemble } from './ffmpeg.js';
import { generateClips } from './generate.js';
import { GeminiOmniGenerator } from './generator/gemini-omni.js';
import type { VideoGenerator } from './generator/types.js';
import { createJobDir, validateSpec } from './job.js';
import { initMeta, META_FILE, readMeta, writeMeta } from './meta.js';
import { synthesizeScenes } from './narrate.js';
import { GeminiTts } from './tts/gemini.js';
import type { TtsEngine } from './tts/types.js';
import { deleteVideo, spawnYutu, uploadInputOf, uploadVideo, type YutuRunner } from './youtube.js';

export interface CliDeps {
  makeGenerator(cfg: PipelineConfig): VideoGenerator;
  makeTts(cfg: PipelineConfig): TtsEngine;
  now(): Date;
  stdout(s: string): void;
  stderr(s: string): void;
  probeTool(cmd: string): Promise<string | null>;
  cwd(): string;
  /** 화면에 표시하지 않고 비밀 값을 입력받는다 */
  readSecret(prompt: string): Promise<string>;
  runYutu: YutuRunner;
  home(): string;
}

const defaultDeps: CliDeps = {
  makeGenerator: (cfg) => new GeminiOmniGenerator(cfg.geminiApiKey, cfg.videoModel),
  makeTts: (cfg) => new GeminiTts(cfg.geminiApiKey, cfg.ttsModel, cfg.ttsVoice),
  now: () => new Date(),
  stdout: (s) => process.stdout.write(s + '\n'),
  stderr: (s) => process.stderr.write(s + '\n'),
  probeTool,
  cwd: () => process.cwd(),
  readSecret,
  runYutu: spawnYutu,
  home: () => homedir(),
};

export const USAGE = `사용법: pipeline <명령> [옵션]
  doctor                                   환경 점검 (node, ffmpeg, ffprobe, yutu, 설정)
  config set-key                           Gemini API 키 입력 (화면에 표시 안 함, 별도 터미널에서 실행)
  config set <key> <value>                 설정 저장 (예: pricing.videoUsdPerSecond 0.07)
  init --spec <job.json> [--output <dir>]  job spec 검증 → 작업 폴더 생성 → 예상 비용
  estimate --job <dir>                     남은 작업 기준 예상 비용
  narrate --job <dir>                      장면별 TTS 나레이션
  generate --job <dir> [--allow-over-cap]  클립 생성 (실패 시 중단, 재시도 없음)
  assemble --job <dir>                     이어붙이기·오디오 합성·자막 번인 → video.mp4
  produce --job <dir> [--allow-over-cap]   narrate → generate → assemble (끝난 단계는 건너뜀)
  upload --job <dir>                       video.mp4 비공개 업로드(AI 생성 표시) → meta.json 기록
  upload-test --file <mp4>                 설정 확인용: 비공개 테스트 업로드 후 바로 삭제
  record-upload --job <dir> --video-id <id> --synthetic <true|false>`;

const CONFIG_KEYS = new Set([
  'videoModel', 'ttsModel', 'ttsVoice', 'costCapUsd', 'subtitleFont', 'outputDir',
  'pricing.videoUsdPerSecond', 'pricing.ttsUsdPerScene',
]);
const NUMBER_KEYS = new Set(['costCapUsd', 'pricing.videoUsdPerSecond', 'pricing.ttsUsdPerScene']);

function jobDirOf(job: string | undefined, cwd: string): string {
  if (!job) throw new SpecError('--job <작업 폴더>가 필요합니다.');
  const dir = isAbsolute(job) ? job : resolve(cwd, job);
  if (!existsSync(join(dir, META_FILE))) throw new SpecError(`작업 폴더에 ${META_FILE}이 없습니다: ${dir}`);
  return dir;
}

function readSpecFile(file: string | undefined, cwd: string): unknown {
  if (!file) throw new SpecError('--spec <job.json>이 필요합니다.');
  const path = isAbsolute(file) ? file : resolve(cwd, file);
  let text: string;
  try {
    text = readFileSync(path, 'utf8').replace(/^﻿/, '');
  } catch {
    throw new SpecError(`spec 파일을 읽을 수 없습니다: ${path}`);
  }
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new SpecError(`spec 파일이 올바른 JSON이 아닙니다: ${String(e)}`);
  }
}

function existingClipCount(jobDir: string): number {
  const m = readMeta(jobDir);
  return m.clips.filter((c) => existsSync(join(jobDir, c.file))).length;
}

async function run(argv: string[], d: CliDeps): Promise<unknown> {
  const [cmd, ...rest] = argv;
  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    strict: true,
    options: {
      spec: { type: 'string' },
      output: { type: 'string' },
      job: { type: 'string' },
      'allow-over-cap': { type: 'boolean' },
      'video-id': { type: 'string' },
      synthetic: { type: 'string' },
      file: { type: 'string' },
    },
  });
  const cwd = d.cwd();
  const allowOverCap = !!values['allow-over-cap'];

  switch (cmd) {
    case 'doctor':
      return doctor(d.probeTool);

    case 'config': {
      const [sub, key, value] = positionals;
      if (sub === 'set-key') {
        const apiKey = (await d.readSecret('Gemini API 키 (입력 내용은 표시되지 않습니다): ')).trim();
        if (!apiKey) throw new ConfigError('API 키가 입력되지 않았습니다.');
        saveConfig({ geminiApiKey: apiKey });
        return { ok: true, key: 'geminiApiKey' };
      }
      if (sub !== 'set' || !key || value === undefined) throw new SpecError(`config set <key> <value>\n${USAGE}`);
      if (key === 'geminiApiKey') {
        throw new ConfigError('API 키는 명령 기록에 남지 않도록 "config set-key"로 입력하세요 (별도 터미널에서 실행).');
      }
      if (!CONFIG_KEYS.has(key)) throw new ConfigError(`알 수 없는 설정 키: ${key} (가능: ${[...CONFIG_KEYS].join(', ')})`);
      let parsed: string | number = value;
      if (NUMBER_KEYS.has(key)) {
        parsed = /^\d+(\.\d+)?$/.test(value) ? Number(value) : NaN;
        if (!(parsed > 0)) throw new ConfigError(`${key}는 0보다 큰 숫자여야 합니다 (소수점은 . 사용): ${value}`);
      }
      const patch: Record<string, unknown> = {};
      if (key.startsWith('pricing.')) patch.pricing = { [key.slice(8)]: parsed };
      else patch[key] = parsed;
      saveConfig(patch as Partial<PipelineConfig>);
      return { ok: true, key };
    }

    case 'init': {
      const cfg = loadConfig(undefined, { requireKey: false });
      const spec = validateSpec(readSpecFile(values.spec, cwd));
      const root = resolve(cwd, values.output ?? cfg.outputDir ?? DEFAULT_CONFIG.outputDir);
      const jobDir = createJobDir(spec, root, d.now());
      const estimate = estimateCost(spec, cfg.pricing, cfg.costCapUsd);
      const meta = initMeta(spec, d.now());
      meta.estimatedCostUsd = estimate.totalUsd;
      writeMeta(jobDir, meta);
      return { jobDir, estimate };
    }

    case 'estimate': {
      const jobDir = jobDirOf(values.job, cwd);
      const cfg = loadConfig(undefined, { requireKey: false });
      return estimateCost(readMeta(jobDir).spec, cfg.pricing, cfg.costCapUsd, existingClipCount(jobDir));
    }

    case 'narrate': {
      const jobDir = jobDirOf(values.job, cwd);
      return withJobLock(jobDir, async () => {
        const cfg = loadConfig();
        const m = await synthesizeScenes(jobDir, d.makeTts(cfg), cfg.pricing.ttsUsdPerScene);
        return { status: m.status, narration: m.narration };
      });
    }

    case 'generate': {
      const jobDir = jobDirOf(values.job, cwd);
      return withJobLock(jobDir, async () => {
        const cfg = loadConfig();
        const m = await generateClips(jobDir, d.makeGenerator(cfg), { pricing: cfg.pricing, capUsd: cfg.costCapUsd, allowOverCap });
        return { status: m.status, actualCostUsd: m.actualCostUsd, clips: m.clips };
      });
    }

    case 'assemble': {
      const jobDir = jobDirOf(values.job, cwd);
      return withJobLock(jobDir, async () => {
        const cfg = loadConfig();
        const m = await assemble(jobDir, { font: cfg.subtitleFont });
        return { status: m.status, video: join(jobDir, 'video.mp4') };
      });
    }

    case 'produce': {
      const jobDir = jobDirOf(values.job, cwd);
      return withJobLock(jobDir, async () => {
        const cfg = loadConfig();
        let m = readMeta(jobDir);
        if (m.status !== 'assembled' && m.status !== 'uploaded') {
          // 아무것도 만들기 전에 비용 상한부터 확인
          const est = estimateCost(m.spec, cfg.pricing, cfg.costCapUsd, existingClipCount(jobDir));
          if (est.exceedsCap && !allowOverCap) throw new CostCapError(est);
          await synthesizeScenes(jobDir, d.makeTts(cfg), cfg.pricing.ttsUsdPerScene);
          await generateClips(jobDir, d.makeGenerator(cfg), { pricing: cfg.pricing, capUsd: cfg.costCapUsd, allowOverCap });
          m = await assemble(jobDir, { font: cfg.subtitleFont });
        }
        return { status: m.status, video: join(jobDir, 'video.mp4'), actualCostUsd: m.actualCostUsd };
      });
    }

    case 'upload': {
      const jobDir = jobDirOf(values.job, cwd);
      return withJobLock(jobDir, async () => {
        const m = readMeta(jobDir);
        if (m.status === 'uploaded' && m.youtube) {
          throw new SpecError(`이미 업로드된 작업입니다: ${m.youtube.url} (중복 업로드하지 않습니다)`, m.youtube);
        }
        if (m.status !== 'assembled') throw new SpecError(`영상이 아직 완성되지 않았습니다 (상태: ${m.status}). produce를 먼저 실행하세요.`);
        const video = join(jobDir, 'video.mp4');
        if (!existsSync(video)) throw new SpecError(`video.mp4가 없습니다: ${video}`);
        const r = await uploadVideo(uploadInputOf(m.spec, video), d.runYutu, d.home());
        const url = `https://youtube.com/shorts/${r.videoId}`;
        m.youtube = {
          videoId: r.videoId, url, privacy: 'private',
          containsSyntheticMedia: r.containsSyntheticMedia,
          uploadedAt: d.now().toISOString(),
        };
        m.status = 'uploaded';
        writeMeta(jobDir, m);
        return { url, videoId: r.videoId, privacy: r.privacy, containsSyntheticMedia: r.containsSyntheticMedia };
      });
    }

    case 'upload-test': {
      if (!values.file) throw new SpecError('--file <테스트 영상>이 필요합니다.');
      const file = isAbsolute(values.file) ? values.file : resolve(cwd, values.file);
      if (!existsSync(file)) throw new SpecError(`파일이 없습니다: ${file}`);
      const r = await uploadVideo(
        { file, title: 'video-pipeline 설정 테스트', description: 'video-pipeline 설정 테스트 (곧 삭제됩니다)', tags: ['test'] },
        d.runYutu, d.home(),
      );
      await deleteVideo(r.videoId, d.runYutu, d.home());
      return { ...r, deleted: true };
    }

    case 'record-upload': {
      const jobDir = jobDirOf(values.job, cwd);
      return withJobLock(jobDir, async () => {
        const videoId = values['video-id'];
        if (!videoId || !/^[\w-]+$/.test(videoId)) throw new SpecError('--video-id <영상 ID>가 필요합니다.');
        if (values.synthetic !== 'true' && values.synthetic !== 'false') throw new SpecError('--synthetic true|false가 필요합니다.');
        const m = readMeta(jobDir);
        const url = `https://youtube.com/shorts/${videoId}`;
        m.youtube = {
          videoId, url, privacy: 'private',
          containsSyntheticMedia: values.synthetic === 'true',
          uploadedAt: d.now().toISOString(),
        };
        m.status = 'uploaded';
        writeMeta(jobDir, m);
        return { url, videoId };
      });
    }

    default:
      throw new SpecError(cmd ? `알 수 없는 명령: ${cmd}\n${USAGE}` : USAGE);
  }
}

export async function main(argv: string[], deps: Partial<CliDeps> = {}): Promise<number> {
  const d = { ...defaultDeps, ...deps };
  try {
    const result = await run(argv, d);
    d.stdout(JSON.stringify(result));
    return 0;
  } catch (e) {
    if (e instanceof PipelineError) {
      d.stderr(JSON.stringify({ error: e.name, message: e.message, details: e.details }));
      return e.exitCode;
    }
    const isArgError = e instanceof TypeError && 'code' in e && String((e as { code: unknown }).code).startsWith('ERR_PARSE_ARGS');
    d.stderr(JSON.stringify({ error: isArgError ? 'ArgError' : 'Error', message: `${String((e as Error)?.message ?? e)}${isArgError ? `\n${USAGE}` : ''}` }));
    return isArgError ? 2 : 1;
  }
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (invokedDirectly) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
