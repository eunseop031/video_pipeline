import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { JobSpec } from './job.js';

export type JobStatus = 'draft' | 'generating' | 'failed' | 'generated' | 'narrated' | 'assembled' | 'uploaded';

export interface ClipRecord {
  index: number;
  file: string;
  model: string;
  operationId: string;
  costUsd: number;
}

export interface Meta {
  spec: JobSpec;
  status: JobStatus;
  createdAt: string;
  updatedAt: string;
  estimatedCostUsd?: number;
  actualCostUsd: number;
  clips: ClipRecord[];
  failure?: { index: number; message: string };
  /** 시작됐지만 아직 회수하지 못한 클립 작업 (재실행 시 새로 만들지 않고 이어 받는다) */
  pending?: { index: number; operationId: string; startedAt: string };
  narration?: {
    model: string;
    voice: string;
    costUsd: number;
    scenes: { index: number; durationSec: number; tempo: number }[];
  };
  youtube?: { videoId: string; url: string; privacy: 'private'; containsSyntheticMedia: boolean; uploadedAt: string };
}

export const META_FILE = 'meta.json';

export function initMeta(spec: JobSpec, now: Date): Meta {
  const t = now.toISOString();
  return { spec, status: 'draft', createdAt: t, updatedAt: t, actualCostUsd: 0, clips: [] };
}

export function readMeta(jobDir: string): Meta {
  return JSON.parse(readFileSync(join(jobDir, META_FILE), 'utf8')) as Meta;
}

export function writeMeta(jobDir: string, meta: Meta): void {
  meta.updatedAt = new Date().toISOString();
  const file = join(jobDir, META_FILE);
  writeFileSync(file + '.tmp', JSON.stringify(meta, null, 2) + '\n', 'utf8');
  renameSync(file + '.tmp', file);
}
