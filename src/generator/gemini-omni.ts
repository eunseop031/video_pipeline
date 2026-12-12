import { writeFileSync } from 'node:fs';
import { GoogleGenAI } from '@google/genai';
import { ClipStillRunningError, type ClipHooks, type ClipRequest, type ClipResult, type VideoGenerator } from './types.js';

/** 이 모듈이 쓰는 Interactions API 부분만 (테스트에서 가짜로 바꿔 끼운다) */
export interface InteractionLike {
  id: string;
  status: string;
  output_video?: { data?: string; uri?: string };
  error?: { message?: string };
}
export interface InteractionsClient {
  interactions: {
    create(params: Record<string, unknown>): Promise<InteractionLike>;
    get(id: string): Promise<InteractionLike>;
  };
}

export interface GeminiOmniOptions {
  client?: InteractionsClient;
  pollMs?: number;
  timeoutMs?: number;
}

const FAILED = new Set(['failed', 'cancelled', 'incomplete', 'budget_exceeded']);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Gemini Omni 1.2 Flash (Interactions API). 근거: docs/notes/api-findings.md §1 */
export class GeminiOmniGenerator implements VideoGenerator {
  private client: InteractionsClient;
  private pollMs: number;
  private timeoutMs: number;

  constructor(apiKey: string, readonly model: string, opts: GeminiOmniOptions = {}) {
    this.client = opts.client ?? (new GoogleGenAI({ apiKey }) as unknown as InteractionsClient);
    this.pollMs = opts.pollMs ?? 10_000;
    this.timeoutMs = opts.timeoutMs ?? 10 * 60_000;
  }

  async generateClip(req: ClipRequest, hooks: ClipHooks = {}): Promise<ClipResult> {
    let it = hooks.resumeOperationId
      ? await this.client.interactions.get(hooks.resumeOperationId)
      : await this.create(req);
    if (!hooks.resumeOperationId) hooks.onStarted?.(it.id);
    return this.waitAndSave(it, req);
  }

  private create(req: ClipRequest): Promise<InteractionLike> {
    return this.client.interactions.create({
      model: this.model,
      input: req.prompt,
      response_format: {
        type: 'video',
        duration: `${req.durationSec}s`,
        aspect_ratio: req.aspectRatio,
        resolution: req.resolution,
        delivery: 'inline',
      },
      background: true,
    });
  }

  private async waitAndSave(first: InteractionLike, req: ClipRequest): Promise<ClipResult> {
    let it = first;
    const id = it.id;
    const deadline = Date.now() + this.timeoutMs;
    while (it.status !== 'completed') {
      if (FAILED.has(it.status)) {
        throw new Error(`영상 생성 ${it.status}: ${it.error?.message ?? '원인 미상'} (interaction ${id})`);
      }
      if (Date.now() > deadline) throw new ClipStillRunningError(id);
      await sleep(this.pollMs);
      it = await this.client.interactions.get(id);
    }
    const data = it.output_video?.data;
    if (!data) throw new Error(`완료됐지만 영상 데이터가 없습니다 (interaction ${id})`);
    writeFileSync(req.outFile, Buffer.from(data, 'base64'));
    return { operationId: id };
  }
}
