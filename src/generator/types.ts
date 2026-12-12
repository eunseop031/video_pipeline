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

export interface ClipHooks {
  /** 서버 작업이 만들어진 즉시 호출 — 프로세스가 끊겨도 id를 남겨 재과금을 막는다 */
  onStarted?(operationId: string): void;
  /** 이전 실행에서 시작된 작업을 새로 만들지 않고 이어서 회수 */
  resumeOperationId?: string;
}

export interface VideoGenerator {
  readonly model: string;
  generateClip(req: ClipRequest, hooks?: ClipHooks): Promise<ClipResult>;
}

/** 기다리다 멈췄지만 서버 작업은 아직 진행 중일 수 있음 → 다시 실행하면 같은 작업을 회수한다 */
export class ClipStillRunningError extends Error {
  constructor(readonly operationId: string) {
    super(`영상 생성이 아직 끝나지 않았습니다 (작업 ${operationId}). 같은 명령을 다시 실행하면 이 작업을 이어서 받아옵니다.`);
    this.name = 'ClipStillRunningError';
  }
}
