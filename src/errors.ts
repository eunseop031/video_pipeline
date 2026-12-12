export class PipelineError extends Error {
  readonly exitCode: number = 1;
  constructor(message: string, readonly details?: unknown) {
    super(message);
    this.name = new.target.name;
  }
}

export class SpecError extends PipelineError {
  override readonly exitCode = 2;
}

export class ConfigError extends PipelineError {
  override readonly exitCode = 2;
}

export class CostCapError extends PipelineError {
  override readonly exitCode = 3;
  constructor(estimate: { totalUsd: number; capUsd: number }) {
    super(
      `예상 비용 $${estimate.totalUsd.toFixed(2)}이 상한 $${estimate.capUsd.toFixed(2)}을 넘습니다. 사용자 확인 후 --allow-over-cap으로 다시 실행하세요.`,
      estimate,
    );
  }
}

export class ClipGenerationError extends PipelineError {
  override readonly exitCode = 4;
  constructor(readonly index: number, cause: string) {
    super(`${index + 1}번째 클립 생성 실패: ${cause}`, { index, cause });
  }
}

export class FfmpegError extends PipelineError {
  override readonly exitCode = 5;
}

export class NarrationTooLongError extends PipelineError {
  override readonly exitCode = 5;
  constructor(readonly sceneIndex: number, readonly durationSec: number) {
    super(
      `${sceneIndex + 1}번째 장면 나레이션이 너무 깁니다 (${durationSec.toFixed(1)}초). 나레이션을 줄여 주세요.`,
      { sceneIndex, durationSec },
    );
  }
}

export class JobLockedError extends PipelineError {
  override readonly exitCode = 6;
}

export class UploadError extends PipelineError {
  override readonly exitCode = 7;
}
