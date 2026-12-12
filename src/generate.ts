import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Pricing } from './config.js';
import { estimateCost, roundUsd } from './cost.js';
import { ClipGenerationError, CostCapError } from './errors.js';
import { ClipStillRunningError, type VideoGenerator } from './generator/types.js';
import { buildClipPrompt, CLIP_SECONDS } from './job.js';
import { readMeta, writeMeta, type ClipRecord, type Meta } from './meta.js';

export interface GenerateOptions {
  pricing: Pricing;
  capUsd: number;
  allowOverCap?: boolean;
}

const DONE_STATES = new Set(['generated', 'assembled', 'uploaded']);

export const clipFileName = (index: number): string => `clips/${String(index + 1).padStart(2, '0')}.mp4`;

/** 클립을 순서대로 만든다. 재시도는 하지 않고, 하나라도 실패하면 그 자리에서 멈춘다. */
export async function generateClips(jobDir: string, gen: VideoGenerator, opts: GenerateOptions): Promise<Meta> {
  const meta = readMeta(jobDir);
  if (DONE_STATES.has(meta.status)) return meta;

  // 파일이 실제로 남아 있는 클립만 "이미 있음"으로 본다 (다시 과금하지 않기 위해)
  meta.clips = meta.clips.filter((c) => existsSync(join(jobDir, c.file)));
  const have = new Set(meta.clips.map((c) => c.index));

  const estimate = estimateCost(meta.spec, opts.pricing, opts.capUsd, have.size);
  if (estimate.exceedsCap && !opts.allowOverCap) throw new CostCapError(estimate);

  meta.status = 'generating';
  meta.estimatedCostUsd = estimate.totalUsd;
  delete meta.failure;
  writeMeta(jobDir, meta);

  const costPerClip = roundUsd(CLIP_SECONDS * opts.pricing.videoUsdPerSecond);
  for (let i = 0; i < meta.spec.scenes.length; i++) {
    if (have.has(i)) continue;
    const file = clipFileName(i);
    const outFile = join(jobDir, file);
    const resumeOperationId = meta.pending?.index === i ? meta.pending.operationId : undefined;
    try {
      const res = await gen.generateClip(
        { prompt: buildClipPrompt(meta.spec, i), durationSec: CLIP_SECONDS, aspectRatio: '9:16', resolution: '720p', outFile },
        {
          resumeOperationId,
          onStarted: (operationId) => {
            meta.pending = { index: i, operationId, startedAt: new Date().toISOString() };
            writeMeta(jobDir, meta);
          },
        },
      );
      const rec: ClipRecord = { index: i, file, model: gen.model, operationId: res.operationId, costUsd: costPerClip };
      meta.clips.push(rec);
      meta.clips.sort((a, b) => a.index - b.index);
      meta.actualCostUsd = roundUsd(meta.actualCostUsd + costPerClip);
      delete meta.pending;
      writeMeta(jobDir, meta);
    } catch (e) {
      rmSync(outFile, { force: true });
      const message = e instanceof Error ? e.message : String(e);
      // 아직 서버에서 도는 작업은 pending으로 남겨 다음 실행이 회수하게 한다 (이중 과금 방지)
      if (!(e instanceof ClipStillRunningError)) delete meta.pending;
      meta.status = 'failed';
      meta.failure = { index: i, message };
      writeMeta(jobDir, meta);
      throw new ClipGenerationError(i, message);
    }
  }

  meta.status = 'generated';
  writeMeta(jobDir, meta);
  return meta;
}
