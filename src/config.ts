import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { ConfigError } from './errors.js';

export interface Pricing {
  videoUsdPerSecond: number;
  ttsUsdPerScene: number;
}

export interface PipelineConfig {
  geminiApiKey: string;
  videoModel: string;
  ttsModel: string;
  ttsVoice: string;
  pricing: Pricing;
  costCapUsd: number;
  subtitleFont: string;
  outputDir: string;
}

export function defaultSubtitleFont(platform: NodeJS.Platform = process.platform): string {
  if (platform === 'win32') return 'Malgun Gothic';
  if (platform === 'darwin') return 'Apple SD Gothic Neo';
  return 'Noto Sans CJK KR';
}

export const DEFAULT_CONFIG: Omit<PipelineConfig, 'geminiApiKey'> = {
  videoModel: 'gemini-omni-1.2-flash',
  ttsModel: 'gemini-3.8-flash-tts',
  ttsVoice: 'Kore',
  pricing: { videoUsdPerSecond: 0.07, ttsUsdPerScene: 0.01 },
  costCapUsd: 10,
  subtitleFont: defaultSubtitleFont(),
  outputDir: 'output',
};

const SETUP_HINT = '/video-setup 을 실행해 설정을 완료하세요.';

export function configDir(): string {
  return process.env.VIDEO_PIPELINE_HOME || join(homedir(), '.video-pipeline');
}

function configFile(dir: string): string {
  return join(dir, 'config.json');
}

function readStored(dir: string): Partial<PipelineConfig> | undefined {
  const file = configFile(dir);
  if (!existsSync(file)) return undefined;
  try {
    return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) as Partial<PipelineConfig>;
  } catch (e) {
    throw new ConfigError(`설정 파일(${file})을 읽을 수 없습니다. ${SETUP_HINT}`, String(e));
  }
}

function merge(base: Partial<PipelineConfig>, patch: Partial<PipelineConfig>): Partial<PipelineConfig> {
  return { ...base, ...patch, pricing: { ...base.pricing, ...patch.pricing } as Pricing };
}

export function loadConfig(dir: string = configDir(), opts: { requireKey?: boolean } = {}): PipelineConfig {
  const requireKey = opts.requireKey ?? true;
  const stored = readStored(dir);
  const envKey = process.env.GEMINI_API_KEY;
  if (requireKey && !stored && !envKey) {
    throw new ConfigError(`설정 파일이 없습니다. ${SETUP_HINT}`);
  }
  const cfg = merge(DEFAULT_CONFIG, stored ?? {}) as PipelineConfig;
  if (envKey) cfg.geminiApiKey = envKey;
  cfg.geminiApiKey ??= '';
  validateNumbers(cfg, dir);
  if (requireKey && !cfg.geminiApiKey) {
    throw new ConfigError(`Gemini API 키가 없습니다. ${SETUP_HINT}`);
  }
  return cfg;
}

export const isPositiveNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

/** 비용 안전장치가 잘못된 값(문자열·NaN·음수)으로 조용히 꺼지지 않게 막는다 */
function validateNumbers(cfg: PipelineConfig, dir: string): void {
  const bad = Object.entries({
    costCapUsd: cfg.costCapUsd,
    'pricing.videoUsdPerSecond': cfg.pricing?.videoUsdPerSecond,
    'pricing.ttsUsdPerScene': cfg.pricing?.ttsUsdPerScene,
  }).filter(([, v]) => !isPositiveNumber(v));
  if (bad.length > 0) {
    throw new ConfigError(
      `설정값이 올바른 양수가 아닙니다: ${bad.map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(', ')} (${configFile(dir)})`,
    );
  }
}

export function saveConfig(patch: Partial<PipelineConfig>, dir: string = configDir()): void {
  mkdirSync(dir, { recursive: true });
  const current = readStored(dir) ?? {};
  const next = merge(current, patch);
  if (next.pricing && Object.keys(next.pricing).length === 0) delete next.pricing;
  const file = configFile(dir);
  writeFileSync(file + '.tmp', JSON.stringify(next, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
  renameSync(file + '.tmp', file);
}
