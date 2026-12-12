import { GoogleGenAI } from '@google/genai';
import { ensureWav } from '../wav.js';
import type { TtsEngine } from './types.js';

export interface TtsClient {
  interactions: {
    create(params: Record<string, unknown>): Promise<{ id?: string; status?: string; output_audio?: { data?: string } }>;
  };
}

/** Gemini TTS (Interactions API). 근거: docs/notes/api-findings.md §2 */
export class GeminiTts implements TtsEngine {
  private client: TtsClient;
  constructor(apiKey: string, readonly model: string, readonly voice: string, opts: { client?: TtsClient } = {}) {
    this.client = opts.client ?? (new GoogleGenAI({ apiKey, httpOptions: { apiVersion: 'v1beta' } }) as unknown as TtsClient);
  }

  async synthesize(text: string): Promise<Buffer> {
    const it = await this.client.interactions.create({
      model: this.model,
      input: text,
      response_format: { type: 'audio', mime_type: 'audio/wav' },
      generation_config: { speech_config: [{ voice: this.voice }] },
    });
    const data = it.output_audio?.data;
    if (!data) throw new Error(`TTS 응답에 오디오가 없습니다 (status ${it.status ?? '?'})`);
    return ensureWav(Buffer.from(data, 'base64'));
  }
}
