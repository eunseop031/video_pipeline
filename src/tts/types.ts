export interface TtsEngine {
  readonly model: string;
  readonly voice: string;
  /** 텍스트 → WAV 바이트 */
  synthesize(text: string): Promise<Buffer>;
}
