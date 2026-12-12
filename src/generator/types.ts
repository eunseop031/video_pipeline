/** 영상 생성 백엔드 인터페이스. Gemini Omni 외 다른 백엔드(Kling 등)도 이 형태로 추가한다. */
export interface ClipRequest {
  prompt: string;
  durationSec: number;
  aspectRatio: '9:16';
  resolution: '720p';
  /** 결과 mp4를 쓸 절대 경로 */
  outFile: string;
}

export interface ClipResult {
  operationId: string;
}

export interface VideoGenerator {
  readonly model: string;
  generateClip(req: ClipRequest): Promise<ClipResult>;
}
