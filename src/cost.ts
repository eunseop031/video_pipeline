import type { Pricing } from './config.js';
import { CLIP_SECONDS, type JobSpec } from './job.js';

export interface CostEstimate {
  clipsToGenerate: number;
  videoSeconds: number;
  videoUsd: number;
  ttsUsd: number;
  totalUsd: number;
  capUsd: number;
  exceedsCap: boolean;
}

export const roundUsd = (n: number): number => Math.round(n * 100 + Number.EPSILON) / 100;

export function estimateCost(spec: JobSpec, pricing: Pricing, capUsd: number, existingClips = 0): CostEstimate {
  for (const [k, v] of Object.entries({ ...pricing, capUsd })) {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) throw new Error(`비용 설정값 ${k}이 올바른 숫자가 아닙니다: ${String(v)}`);
  }
  const clipsToGenerate = Math.max(0, spec.scenes.length - existingClips);
  const videoSeconds = clipsToGenerate * CLIP_SECONDS;
  const rawVideo = videoSeconds * pricing.videoUsdPerSecond;
  const rawTts = spec.scenes.length * pricing.ttsUsdPerScene;
  const totalUsd = roundUsd(rawVideo + rawTts);
  return {
    clipsToGenerate,
    videoSeconds,
    videoUsd: roundUsd(rawVideo),
    ttsUsd: roundUsd(rawTts),
    totalUsd,
    capUsd,
    exceedsCap: totalUsd > capUsd,
  };
}
