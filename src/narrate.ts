import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { roundUsd } from './cost.js';
import { NarrationTooLongError } from './errors.js';
import { readMeta, writeMeta, type Meta } from './meta.js';
import type { TtsEngine } from './tts/types.js';
import { wavDurationSec } from './wav.js';

/** 장면 시작 후 나레이션이 시작되기까지 */
export const LEAD_IN_SEC = 0.3;
/** 나레이션이 들어갈 수 있는 길이: 15초 - 리드인 0.3 - 여유 0.2 */
export const SLOT_SEC = 14.5;
export const MAX_TEMPO = 1.25;

export const sceneWavFile = (index: number): string => `narration/scene-${String(index + 1).padStart(2, '0')}.wav`;

export function planTempo(sceneIndex: number, durationSec: number): number {
  if (durationSec <= SLOT_SEC) return 1;
  if (durationSec <= SLOT_SEC * MAX_TEMPO) return durationSec / SLOT_SEC;
  throw new NarrationTooLongError(sceneIndex, durationSec);
}

/** 장면마다 같은 목소리로 TTS를 만들고, 길면 속도를 정한다. 클립 생성 전에 돌려 비용 쓰기 전에 길이 문제를 잡는다. */
export async function synthesizeScenes(jobDir: string, tts: TtsEngine, ttsUsdPerScene = 0): Promise<Meta> {
  const meta = readMeta(jobDir);
  const scenes = meta.spec.scenes;
  if (meta.narration && scenes.every((_, i) => existsSync(join(jobDir, sceneWavFile(i))))) return meta;

  mkdirSync(join(jobDir, 'narration'), { recursive: true });
  const timings: { index: number; durationSec: number; tempo: number }[] = [];
  const errors: NarrationTooLongError[] = [];
  for (let i = 0; i < scenes.length; i++) {
    const wav = await tts.synthesize(scenes[i].narration);
    writeFileSync(join(jobDir, sceneWavFile(i)), wav);
    const raw = wavDurationSec(wav);
    try {
      const tempo = planTempo(i, raw);
      timings.push({ index: i, durationSec: raw / tempo, tempo });
    } catch (e) {
      if (e instanceof NarrationTooLongError) errors.push(e);
      else throw e;
    }
  }
  if (errors.length > 0) throw errors[0];

  meta.narration = { model: tts.model, voice: tts.voice, costUsd: roundUsd(scenes.length * ttsUsdPerScene), scenes: timings };
  meta.actualCostUsd = roundUsd(meta.actualCostUsd + meta.narration.costUsd);
  if (meta.status === 'draft') meta.status = 'narrated';
  writeMeta(jobDir, meta);
  return meta;
}
