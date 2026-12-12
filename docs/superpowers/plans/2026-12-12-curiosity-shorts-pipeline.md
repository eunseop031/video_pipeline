# 호기심 쇼츠 자동 생성 파이프라인 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `/make-video` 한 번의 대화로 호기심형 주제 선정 → 15~60초 9:16 쇼츠 AI 생성 → YouTube 비공개 업로드까지 처리하는 Claude Code 플러그인을 만든다.

**Architecture:** 저장소 루트가 곧 플러그인이다. 판단이 필요한 일(트렌드 탐색, 개요·나레이션·프롬프트 작성, 사실 검증, 승인 진행, 업로드 호출)은 스킬(`skills/*/SKILL.md`)이 맡고, 결정적인 일(스펙 검증, 비용 계산, 클립 생성, TTS, ffmpeg 편집, meta.json 기록)은 `dist/pipeline.js` CLI가 맡는다. 스킬은 `job.json`(JobSpec)을 써서 CLI에 넘기고, CLI는 결과를 JSON으로 stdout에 낸다. 업로드는 yutu MCP를 스킬이 직접 호출한다.

**Tech Stack:** Node.js ≥ 20 + TypeScript, esbuild(단일 번들), vitest, `@google/genai`, 시스템 ffmpeg/ffprobe, yutu(MCP).

**Spec:** `docs/기획서.md`

## Global Constraints

- 영상 길이 ∈ {15, 30, 45, 60}초, 클립 수 = 길이 ÷ 15, 클립 1개 = 15초 (§4.1)
- 형식: 9:16 세로, 720p (720×1280) (§4.1, §6)
- 비용 상한: 영상 1개당 **$10** — 초과 예상 시 생성하지 않고 사용자 확인 (§6)
- 단가 기본값 `$0.07/초` — 코드에 하드코딩하지 말고 설정값 (§6, §13)
- 클립 생성 **재시도 없음**. 하나라도 실패하면 중단, 성공 클립 보존, 업로드 안 함 (§6)
- 영상 프롬프트는 영어, 모든 클립에 같은 스타일 문구, **화면 내 텍스트 금지**, 음성 없음 (§4.4)
- 나레이션: 장면당 1~2문장, 시청자에게 질문·구독/좋아요/댓글 유도·과장 감탄 금지 (§4.3)
- 출처 링크는 영상 설명란에 넣지 않고 `meta.json`에만 (§4.5, §4.6)
- 해시태그에 `#shorts` 항상 포함 (§4.6)
- 업로드는 항상 **비공개** + `containsSyntheticMedia = true` (§9)
- 비밀 정보는 `~/.video-pipeline/`에만 저장 (플러그인 폴더 밖). 테스트에서는 `VIDEO_PIPELINE_HOME` 환경변수로 경로를 바꾼다 (§10)
- 결과물 경로: `output/<YYYYMMDD_HHmm>_<slug>/` 아래 `clips/NN.mp4`, `narration.wav`, `subtitles.srt`, `video.mp4`, `meta.json` (§8)
- Python 사용 금지 (미설치 환경) (§10)
- ffmpeg는 시스템 설치본 사용 (§7)
- 예약 실행(cron), 자동 공개 전환은 만들지 않는다 (§1)
- 사용자 대상 문구·문서는 한국어

## Review Focus

1. **한글·공백이 섞인 Windows 경로**(예: `C:\Users\홍 길동\output\...`)에서 ffmpeg `subtitles` 필터가 경로 이스케이프 문제로 실패하지 않아야 한다 → Task 8에서 공백·한글 포함 임시 경로로 조립 테스트.
2. **생성 클립의 사양이 요청과 다를 때**(오디오 트랙 없음, 해상도 다름, 15초보다 짧거나 김) 조립이 깨지지 않고 720×1280·정확히 15초로 정규화되어야 한다 → Task 8 테스트.
3. **나레이션이 클립 슬롯보다 길 때** 조용히 잘리거나 다음 장면과 겹치지 않고, 허용 범위면 속도 조정, 아니면 어느 장면인지 밝히는 오류 → Task 6 테스트.
4. **실패 후 같은 작업을 다시 실행할 때** 이미 돈을 내고 만든 클립을 덮어쓰거나 다시 과금하지 않아야 한다(이미 있는 클립은 건너뛰고 비용 추정에서도 제외) → Task 3, Task 5 테스트.
5. **API 키·설정이 없을 때** 어떤 외부 호출도 하기 전에 `/video-setup`을 안내하는 오류로 끝나야 한다 → Task 1, Task 9 테스트.

---

## File Structure

```
.claude-plugin/plugin.json          플러그인 매니페스트
.claude-plugin/marketplace.json     마켓플레이스 등록
.mcp.json                           yutu MCP 서버 등록
skills/make-video/SKILL.md          메인 흐름 (주제→길이→개요→승인→생성→업로드)
skills/video-setup/SKILL.md         설정 마법사
src/cli.ts                          서브커맨드 라우팅, JSON 출력, 종료 코드
src/errors.ts                       오류 클래스 + 종료 코드
src/config.ts                       ~/.video-pipeline/config.json 로드·저장
src/job.ts                          JobSpec 타입·검증·프롬프트 조립·작업 폴더 생성
src/meta.ts                         meta.json 타입·읽기·원자적 쓰기
src/cost.ts                         비용 추정·상한 판단
src/generator/types.ts              VideoGenerator 인터페이스 (교체 가능)
src/generator/gemini-omni.ts        Gemini Omni 1.2 Flash 구현
src/generate.ts                     클립 순차 생성·중단 처리
src/tts/types.ts, src/tts/gemini.ts TtsEngine 인터페이스 + Gemini TTS
src/wav.ts                          PCM→WAV, WAV 길이
src/narrate.ts                      장면별 TTS·속도 조정·narration.wav
src/srt.ts                          자막 큐 분할·SRT 생성
src/ffmpeg.ts                       ffmpeg/ffprobe 실행, 클립 정규화·조립·번인
src/doctor.ts                       환경 점검(node, ffmpeg, yutu, 설정)
tests/**/*.test.ts                  vitest
tests/helpers/fixtures.ts           validSpec(), lavfi 테스트 클립 생성기, Fake 엔진
docs/notes/api-findings.md          Task 4 스파이크 결과
dist/pipeline.js                    esbuild 번들 (커밋함 — 플러그인 설치 시 빌드 없이 실행)
```

### 종료 코드 (src/errors.ts)

| 코드 | 클래스 | 의미 |
|---|---|---|
| 0 | — | 성공 |
| 1 | (기타) | 예상 못 한 오류 |
| 2 | `SpecError`, `ConfigError` | 입력·설정 오류 |
| 3 | `CostCapError` | 비용 상한 초과 (생성 안 함) |
| 4 | `ClipGenerationError` | 클립 생성 실패 (중단됨) |
| 5 | `FfmpegError`, `NarrationTooLongError` | 후처리 실패 |

모든 오류 클래스는 `PipelineError extends Error { exitCode: number; details?: unknown }`를 상속한다. CLI는 실패 시 stderr에 `{"error": name, "message", "details"}` JSON 한 줄을 쓴다.

---

### Task 1: 프로젝트 기반 + 설정 로더

**Files:**
- Create: `package.json`, `tsconfig.json`, `vitest.config.ts`, `src/errors.ts`, `src/config.ts`
- Test: `tests/config.test.ts`

**Interfaces:**
- Produces:
  - `src/errors.ts`: 위 표의 클래스들. `NarrationTooLongError(sceneIndex: number, durationSec: number)`, `ClipGenerationError(index: number, cause: string)`, `CostCapError(estimate: CostEstimate)`(타입은 `import type`).
  - `src/config.ts`:
    ```ts
    export interface Pricing { videoUsdPerSecond: number; ttsUsdPerScene: number }
    export interface PipelineConfig {
      geminiApiKey: string; videoModel: string; ttsModel: string; ttsVoice: string;
      pricing: Pricing; costCapUsd: number; subtitleFont: string; outputDir: string;
    }
    export const DEFAULT_CONFIG: Omit<PipelineConfig, 'geminiApiKey'>
    export function configDir(): string            // $VIDEO_PIPELINE_HOME ?? ~/.video-pipeline
    export function loadConfig(dir?: string): PipelineConfig
    export function saveConfig(patch: Partial<PipelineConfig>, dir?: string): void
    ```
  - 기본값: `pricing.videoUsdPerSecond = 0.07`, `pricing.ttsUsdPerScene = 0.01`, `costCapUsd = 10`, `subtitleFont = 'Malgun Gothic'`, `outputDir = 'output'`(cwd 기준 상대경로), `videoModel`/`ttsModel`/`ttsVoice`는 Task 4 결과로 확정(그전엔 `'gemini-omni-1.2-flash'`, `'gemini-2.5-flash-preview-tts'`, `'Kore'` 임시값).

- [ ] **Step 1: 프로젝트 초기화**

`package.json`: `"type": "module"`, `"engines": {"node": ">=20"}`, scripts `test: vitest run`, `build: esbuild src/cli.ts --bundle --platform=node --format=esm --target=node20 --outfile=dist/pipeline.js`, `typecheck: tsc --noEmit`. devDeps: `typescript`, `esbuild`, `vitest`, `@types/node`. deps: `@google/genai`. `tsconfig.json`: `strict`, `module/moduleResolution: NodeNext`, `noEmit`.

Run: `npm install`
Expected: 오류 없이 설치

- [ ] **Step 2: 실패하는 테스트 작성** (`tests/config.test.ts`, 각 테스트는 `mkdtemp` 임시 폴더를 dir로 사용)

```ts
test('설정 파일이 없으면 /video-setup을 안내하는 ConfigError', () => {
  expect(() => loadConfig(emptyDir)).toThrow(ConfigError);
  expect(() => loadConfig(emptyDir)).toThrow(/video-setup/);
});
test('API 키가 비어 있으면 ConfigError', () => {
  saveConfig({ geminiApiKey: '' }, dir);
  expect(() => loadConfig(dir)).toThrow(/video-setup/);
});
test('저장한 값은 기본값 위에 병합된다', () => {
  saveConfig({ geminiApiKey: 'k', costCapUsd: 5 }, dir);
  const c = loadConfig(dir);
  expect(c.costCapUsd).toBe(5);
  expect(c.pricing.videoUsdPerSecond).toBe(0.07);
});
test('GEMINI_API_KEY 환경변수가 파일 값보다 우선', () => { /* env 설정 후 loadConfig().geminiApiKey === env 값 */ });
test('configDir은 VIDEO_PIPELINE_HOME을 따른다', () => { /* ... */ });
test('saveConfig는 기존 값을 보존하며 부분 갱신', () => { /* 두 번 저장 후 둘 다 존재 */ });
```

- [ ] **Step 3: 실행해서 실패 확인** — Run: `npx vitest run tests/config.test.ts` / Expected: FAIL (모듈 없음)

- [ ] **Step 4: `src/errors.ts`, `src/config.ts` 구현** — `saveConfig`는 폴더를 만들고 `config.json`을 UTF-8 JSON으로 쓴다. 중첩 객체(`pricing`)는 얕은 병합 한 단계 더.

- [ ] **Step 5: 통과 확인** — Run: `npx vitest run && npm run typecheck` / Expected: PASS

- [ ] **Step 6: Commit** — `git add -A && git commit -m "feat: 프로젝트 기반과 설정 로더"`

---

### Task 2: JobSpec 검증 + 작업 폴더 + meta.json

**Files:**
- Create: `src/job.ts`, `src/meta.ts`, `tests/helpers/fixtures.ts`
- Test: `tests/job.test.ts`, `tests/meta.test.ts`

**Interfaces:**
- Consumes: `SpecError` (Task 1)
- Produces (`src/job.ts`):
  ```ts
  export type DurationSec = 15 | 30 | 45 | 60
  export type SceneRole = 'hook' | 'intro' | 'principle' | 'analogy' | 'conclusion'
  export interface Scene { role: SceneRole; description: string; narration: string; prompt: string }
  export interface Source { url: string; title?: string; claim?: string }
  export interface JobSpec {
    topic: string; topicSource: 'suggested' | 'manual'; slug: string; durationSec: DurationSec;
    hook: string; conclusion: string; stylePrompt: string; scenes: Scene[];
    title: string; description: string; hashtags: string[]; sources: Source[];
  }
  export const CLIP_SECONDS = 15
  export const ROLE_PLAN: Record<DurationSec, SceneRole[]>  // 15:[hook] 30:[intro,principle] 45:[intro,principle,conclusion] 60:[intro,principle,analogy,conclusion]
  export const MAX_NARRATION_CHARS = 85
  export const BANNED_NARRATION_PATTERNS: RegExp[]
  export const NO_TEXT_CLAUSE: string  // "No text, letters, captions, subtitles, logos or watermarks anywhere in the frame."
  export const NO_VOICE_CLAUSE: string // "No speech or voices; ambient sound only."
  export function validateSpec(raw: unknown): JobSpec
  export function buildClipPrompt(spec: JobSpec, index: number): string
  export function createJobDir(spec: JobSpec, outputRoot: string, now: Date): string
  ```
- Produces (`src/meta.ts`):
  ```ts
  export type JobStatus = 'draft' | 'generating' | 'failed' | 'generated' | 'narrated' | 'assembled' | 'uploaded'
  export interface ClipRecord { index: number; file: string; model: string; operationId: string; costUsd: number }
  export interface Meta {
    spec: JobSpec; status: JobStatus; createdAt: string; updatedAt: string;
    estimatedCostUsd?: number; actualCostUsd: number; clips: ClipRecord[];
    failure?: { index: number; message: string };
    narration?: { model: string; voice: string; scenes: { index: number; durationSec: number; tempo: number }[] };
    youtube?: { videoId: string; url: string; privacy: 'private'; containsSyntheticMedia: boolean };
  }
  export function readMeta(jobDir: string): Meta
  export function writeMeta(jobDir: string, meta: Meta): void   // tmp 파일에 쓴 뒤 rename
  export function initMeta(spec: JobSpec, now: Date): Meta
  ```
  (`spec` 안에 §8의 주제·출처 구분·길이·개요·나레이션·프롬프트·사실검증 출처·제목/설명/해시태그가 모두 들어간다.)
- `tests/helpers/fixtures.ts`: `validSpec(overrides?: Partial<JobSpec>): JobSpec` — 60초, 장면 4개, 정상 값.

- [ ] **Step 1: 실패하는 테스트 작성** (`tests/job.test.ts`)

```ts
test.each([[15,1],[30,2],[45,3],[60,4]])('%i초는 장면 %i개', (d, n) => {
  expect(validateSpec(validSpec({ durationSec: d as DurationSec, scenes: scenesOf(n) })).scenes).toHaveLength(n);
});
test('장면 수가 길이와 안 맞으면 SpecError', () => { expect(() => validateSpec(validSpec({ durationSec: 30 }))).toThrow(SpecError); });
test('허용되지 않은 길이(20초)는 SpecError', ...);
test.each(['여러분의 생각은 어떠신가요?', '구독과 좋아요 부탁드려요', '댓글로 알려주세요', '정말 놀랍지 않나요?'])
  ('금지 나레이션 "%s"는 SpecError', (line) => { /* scenes[0].narration = line → toThrow(SpecError) */ });
test('나레이션 85자 초과는 SpecError, 메시지에 장면 번호 포함', ...);
test('문제가 여러 개면 한 번에 모두 details에 담는다', () => { /* 장면수 오류 + 금지어 → details.length >= 2 */ });
test('#shorts가 없으면 맨 앞에 추가, 중복 없음', () => { expect(validateSpec(validSpec({ hashtags: ['#과학'] })).hashtags).toEqual(['#shorts', '#과학']); });
test('제목 100자 초과는 SpecError', ...);
test('설명에 URL이 있으면 SpecError (출처는 meta.json에만)', ...);
test('sources가 비어 있으면 SpecError (사실 검증 필수)', ...);
test('slug는 [a-z0-9-]로 정리, 비면 "video"', () => { expect(validateSpec(validSpec({ slug: 'Tornado Spin!!' })).slug).toBe('tornado-spin'); });
test('buildClipPrompt는 공통 스타일 + 장면 프롬프트 + NO_TEXT + NO_VOICE', () => {
  const p = buildClipPrompt(validSpec(), 1);
  expect(p).toContain(validSpec().stylePrompt);
  expect(p).toContain(validSpec().scenes[1].prompt);
  expect(p).toContain(NO_TEXT_CLAUSE); expect(p).toContain(NO_VOICE_CLAUSE);
});
test('createJobDir은 output/20261212_1430_tornado-spin/clips 생성', () => {
  const d = createJobDir(validSpec({ slug: 'tornado-spin' }), root, new Date(2026, 11, 12, 14, 30));
  expect(basename(d)).toBe('20261212_1430_tornado-spin');
  expect(existsSync(join(d, 'clips'))).toBe(true);
});
test('같은 분에 같은 slug면 _2 접미사로 새 폴더', ...);
```

`BANNED_NARRATION_PATTERNS`는 최소 `/여러분/`, `/구독/`, `/좋아요/`, `/댓글/`, `/어떠신가요|어떻게 생각/`, `/않나요\?/`, `/[?？]\s*$/`(질문으로 끝남) 을 포함한다. `hook`(주제 질문)은 나레이션 검사 대상이 아니다 — 15초 영상의 `hook` 장면 나레이션은 첫 문장이 질문이어도 되므로, 질문 종결 패턴은 **마지막 장면**에만 적용한다.

`tests/meta.test.ts`: `writeMeta` 후 `readMeta` 왕복 시 한글 그대로(`spec.topic === '토네이도는 왜 돌까'`), 파일이 UTF-8(BOM 없음), 쓰기 후 `.tmp` 파일이 남지 않음.

- [ ] **Step 2: 실패 확인** — Run: `npx vitest run tests/job.test.ts tests/meta.test.ts` / Expected: FAIL

- [ ] **Step 3: 구현** — `validateSpec`은 모든 문제를 `string[]`로 모은 뒤 비어 있지 않으면 `new SpecError(msg, problems)`.

- [ ] **Step 4: 통과 확인** — Run: `npx vitest run` / Expected: PASS

- [ ] **Step 5: Commit** — `git commit -m "feat: JobSpec 검증, 작업 폴더, meta.json"`

---

### Task 3: 비용 추정

**Files:**
- Create: `src/cost.ts`
- Test: `tests/cost.test.ts`

**Interfaces:**
- Consumes: `JobSpec`, `CLIP_SECONDS` (Task 2), `Pricing` (Task 1)
- Produces:
  ```ts
  export interface CostEstimate {
    clipsToGenerate: number; videoSeconds: number; videoUsd: number; ttsUsd: number;
    totalUsd: number; capUsd: number; exceedsCap: boolean;
  }
  export function estimateCost(spec: JobSpec, pricing: Pricing, capUsd: number, existingClips?: number): CostEstimate
  ```

- [ ] **Step 1: 실패하는 테스트**

```ts
test('60초 기본 단가: 4×15×0.07 + 4×0.01 = 4.24', () => {
  const e = estimateCost(validSpec(), { videoUsdPerSecond: 0.07, ttsUsdPerScene: 0.01 }, 10);
  expect(e.videoUsd).toBeCloseTo(4.2); expect(e.totalUsd).toBeCloseTo(4.24); expect(e.exceedsCap).toBe(false);
});
test('단가가 올라 상한 초과면 exceedsCap', () => { /* videoUsdPerSecond 0.2 → 12.04 > 10 */ });
test('정확히 상한과 같으면 초과 아님', ...);
test('이미 있는 클립 2개는 영상 비용에서 제외 (TTS는 전체)', () => {
  expect(estimateCost(validSpec(), p, 10, 2).clipsToGenerate).toBe(2);
});
test('금액은 센트 단위 반올림', ...);
```

- [ ] **Step 2: 실패 확인** — Run: `npx vitest run tests/cost.test.ts` / Expected: FAIL
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인** — Expected: PASS
- [ ] **Step 5: Commit** — `git commit -m "feat: 비용 추정과 상한 판단"`

---

### Task 4: 스파이크 — 외부 API 실제 동작 확인 (코드 산출물 없음, 문서만)

> ⚠️ 실제 API 키가 필요하고 클립 1개 생성에 약 $1이 든다. **실행 전 사용자 승인 필요.** 키는 `saveConfig`로 `~/.video-pipeline/config.json`에 넣고 저장소에 남기지 않는다.

**Files:**
- Create: `docs/notes/api-findings.md`, (임시) `scratch/` — 커밋하지 않음 (`.gitignore`에 `scratch/` 추가)

**Interfaces:**
- Produces: `docs/notes/api-findings.md`에 아래 항목별 **확인된 사실과 근거 링크**. Task 5·6·10이 이 문서를 따른다.

- [ ] **Step 1: Gemini Omni 1.2 Flash 공식 문서 확인 후 기록**
  - 정확한 모델 ID, `@google/genai`의 호출 메서드(예: `ai.models.generateVideos` + operation 폴링인지), 요청 파라미터 이름(길이·종횡비 `9:16`·해상도 `720p`·참조 이미지), 최대 길이 15초 확인, 결과 다운로드 방법, 오디오 생성 여부·끄는 방법
  - 현재 공식 단가($/초) → `DEFAULT_CONFIG.pricing.videoUsdPerSecond` 갱신 여부 결정
  - 실패 응답 형태(안전 필터 차단, 할당량 초과)
- [ ] **Step 2: Gemini TTS 확인 후 기록** — 모델 ID, 한국어 지원 음성 이름, 출력 형식(PCM 샘플레이트·비트·채널), 단가
- [ ] **Step 3: `scratch/spike.ts`로 9:16 15초 클립 1개 실제 생성 + TTS 한 문장 생성** — 결과를 `ffprobe`로 확인해 실제 해상도·길이·오디오 트랙 유무를 기록
- [ ] **Step 4: yutu 확인 후 기록** — 설치(`winget install yutu` 등), MCP 실행 명령(예: `yutu mcp`), 자격증명 파일 경로를 지정하는 방법(환경변수/플래그), MCP 도구 이름과 영상 업로드 도구의 인자: **비공개(`privacy`) 지원 여부**, **`containsSyntheticMedia` 지원 여부**, 업로드 후 영상 ID 반환 형태, 영상 삭제 도구 이름
- [ ] **Step 5: 결론 섹션 작성** — (a) Task 1 기본 모델 ID·단가·음성 값, (b) yutu가 AI 생성 표시를 지원하는지 → Task 10의 분기 결정, (c) 생성 클립에 오디오가 없으면 Task 8의 무음 트랙 처리가 기본 경로가 됨
- [ ] **Step 6: `DEFAULT_CONFIG` 값 갱신 + Commit** — `git commit -m "docs: 외부 API 스파이크 결과, 기본 모델값 확정"`

---

### Task 5: 영상 생성기 인터페이스 + Gemini 구현 + 순차 생성

**Files:**
- Create: `src/generator/types.ts`, `src/generator/gemini-omni.ts`, `src/generate.ts`
- Modify: `tests/helpers/fixtures.ts` (FakeGenerator 추가)
- Test: `tests/generate.test.ts`

**Interfaces:**
- Consumes: `buildClipPrompt`, `CLIP_SECONDS` (Task 2), `readMeta`/`writeMeta`/`Meta` (Task 2), `estimateCost` (Task 3), `ClipGenerationError`, `CostCapError` (Task 1), `docs/notes/api-findings.md` (Task 4)
- Produces:
  ```ts
  // src/generator/types.ts
  export interface ClipRequest { prompt: string; durationSec: number; aspectRatio: '9:16'; resolution: '720p'; outFile: string }
  export interface ClipResult { operationId: string }
  export interface VideoGenerator { readonly model: string; generateClip(req: ClipRequest): Promise<ClipResult> }
  // src/generator/gemini-omni.ts
  export class GeminiOmniGenerator implements VideoGenerator { constructor(apiKey: string, model: string) }
  // src/generate.ts
  export interface GenerateOptions { pricing: Pricing; capUsd: number; allowOverCap?: boolean }
  export async function generateClips(jobDir: string, gen: VideoGenerator, opts: GenerateOptions): Promise<Meta>
  ```
- `tests/helpers/fixtures.ts`에 `FakeGenerator(failAt?: number)` 추가: 호출 기록을 `calls: ClipRequest[]`에 남기고, `outFile`에 더미 바이트를 쓰며, `failAt` 인덱스에서 throw.

- [ ] **Step 1: 실패하는 테스트** (`createJobDir` + `writeMeta(initMeta(...))`로 준비)

```ts
test('장면 수만큼 순서대로 clips/01.mp4.. 생성, meta에 operationId·비용 기록, status generated', async () => {
  const meta = await generateClips(dir, fake, opts);
  expect(fake.calls.map(c => basename(c.outFile))).toEqual(['01.mp4','02.mp4','03.mp4','04.mp4']);
  expect(fake.calls.every(c => c.aspectRatio === '9:16' && c.resolution === '720p' && c.durationSec === 15)).toBe(true);
  expect(meta.status).toBe('generated'); expect(meta.actualCostUsd).toBeCloseTo(4.2);
});
test('3번째에서 실패하면 즉시 중단, 재시도 없음, 1·2번 보존, status failed, ClipGenerationError', async () => {
  const fake = new FakeGenerator(2);
  await expect(generateClips(dir, fake, opts)).rejects.toThrow(ClipGenerationError);
  expect(fake.calls).toHaveLength(3);
  expect(existsSync(join(dir,'clips','01.mp4')) && existsSync(join(dir,'clips','02.mp4'))).toBe(true);
  const m = readMeta(dir); expect(m.status).toBe('failed'); expect(m.failure?.index).toBe(2); expect(m.clips).toHaveLength(2);
});
test('상한 초과 추정이면 생성기를 한 번도 부르지 않고 CostCapError', ...);
test('allowOverCap이면 상한 초과여도 진행', ...);
test('재실행 시 이미 있는 클립은 건너뛰고 비용을 다시 더하지 않는다', async () => {
  await expect(generateClips(dir, new FakeGenerator(2), opts)).rejects.toThrow();
  const fake2 = new FakeGenerator();
  const m = await generateClips(dir, fake2, opts);
  expect(fake2.calls.map(c => basename(c.outFile))).toEqual(['03.mp4','04.mp4']);
  expect(m.actualCostUsd).toBeCloseTo(4.2);
});
test('각 요청 프롬프트는 buildClipPrompt 결과와 같다', ...);
```

- [ ] **Step 2: 실패 확인** — Run: `npx vitest run tests/generate.test.ts` / Expected: FAIL
- [ ] **Step 3: `generateClips` 구현** — 추정은 `estimateCost(spec, pricing, capUsd, 존재하는 클립 수)`. 클립 하나 끝날 때마다 `writeMeta`(중간에 프로세스가 죽어도 기록 보존). 실패 시 생성 중이던 부분 파일은 삭제.
- [ ] **Step 4: 통과 확인** — Expected: PASS
- [ ] **Step 5: `GeminiOmniGenerator` 구현** — Task 4 문서대로 호출·폴링(10초 간격, 최대 10분 후 타임아웃 = 실패)·다운로드. 단위 테스트 없음; Step 6에서 실물 확인.
- [ ] **Step 6: 실물 확인 (사용자 승인 후, 약 $1)** — `scratch/`에서 15초 단일 장면 spec으로 `generateClips` 실행 → `ffprobe clips/01.mp4`가 9:16 세로 영상이면 통과
- [ ] **Step 7: Commit** — `git commit -m "feat: 교체 가능한 영상 생성기와 순차 클립 생성"`

---

### Task 6: TTS 나레이션 + 속도 조정

**Files:**
- Create: `src/wav.ts`, `src/tts/types.ts`, `src/tts/gemini.ts`, `src/narrate.ts`
- Modify: `tests/helpers/fixtures.ts` (FakeTts 추가)
- Test: `tests/wav.test.ts`, `tests/narrate.test.ts`

**Interfaces:**
- Consumes: `Meta`, `readMeta`/`writeMeta`, `CLIP_SECONDS`, `NarrationTooLongError`, Task 4 문서
- Produces:
  ```ts
  // src/wav.ts
  export function pcmToWav(pcm: Buffer, sampleRate?: number /*24000*/, channels?: number /*1*/, bitsPerSample?: number /*16*/): Buffer
  export function wavDurationSec(wav: Buffer): number
  // src/tts/types.ts
  export interface TtsEngine { readonly model: string; readonly voice: string; synthesize(text: string): Promise<Buffer /* WAV */> }
  // src/tts/gemini.ts
  export class GeminiTts implements TtsEngine { constructor(apiKey: string, model: string, voice: string) }
  // src/narrate.ts
  export const LEAD_IN_SEC = 0.3
  export const SLOT_SEC = 14.5           // CLIP_SECONDS - 리드인 - 0.2초 여유
  export const MAX_TEMPO = 1.25
  export function planTempo(sceneIndex: number, durationSec: number): number   // ≤ SLOT_SEC → 1, ≤ SLOT_SEC*MAX_TEMPO → durationSec/SLOT_SEC, 그 외 NarrationTooLongError
  export async function synthesizeScenes(jobDir: string, tts: TtsEngine): Promise<Meta>
  ```
  `synthesizeScenes`는 장면마다 **같은 음성**으로 TTS를 호출해 `narration/scene-NN.wav`에 저장하고, `planTempo`로 템포를 정해 `meta.narration`에 `{index, durationSec(조정 후), tempo}`를 기록, status `narrated`. 하나의 긴 TTS 대신 장면별로 나누는 이유: 장면 경계 타이밍을 정확히 얻어 자막·클립과 맞추기 위함(음성은 하나로 통일). 최종 `narration.wav` 합성은 Task 8의 ffmpeg가 한다.

- [ ] **Step 1: 실패하는 테스트**

```ts
// wav.test.ts
test('24kHz 16bit mono PCM 48000바이트 → 1.0초 WAV', () => {
  expect(wavDurationSec(pcmToWav(Buffer.alloc(48000)))).toBeCloseTo(1.0);
});
test('RIFF/WAVE 헤더 44바이트', ...);
// narrate.test.ts
test('14.5초 이하면 템포 1', () => expect(planTempo(0, 12)).toBe(1));
test('16초면 16/14.5 배속', () => expect(planTempo(0, 16)).toBeCloseTo(16/14.5));
test('18.2초(>14.5×1.25)면 장면 번호를 담은 NarrationTooLongError', () => {
  expect(() => planTempo(2, 18.2)).toThrow(NarrationTooLongError);
  expect(() => planTempo(2, 18.2)).toThrow(/3번째 장면/);
});
test('synthesizeScenes: 장면별 wav 저장, 모든 호출이 같은 voice, meta.narration 기록', async () => { /* FakeTts가 텍스트 길이×0.15초 무음 WAV 반환 */ });
test('한 장면이라도 너무 길면 오류 전 meta를 바꾸지 않는다', ...);
```

- [ ] **Step 2: 실패 확인** — Run: `npx vitest run tests/wav.test.ts tests/narrate.test.ts` / Expected: FAIL
- [ ] **Step 3: 구현** (`GeminiTts`는 Task 4에서 확인한 출력 형식의 PCM을 `pcmToWav`로 감쌈)
- [ ] **Step 4: 통과 확인** — Expected: PASS
- [ ] **Step 5: Commit** — `git commit -m "feat: 장면별 TTS 나레이션과 속도 조정"`

---

### Task 7: 자막(SRT) 생성

**Files:**
- Create: `src/srt.ts`
- Test: `tests/srt.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface SubtitleScene { text: string; startSec: number; durationSec: number }
  export const MAX_LINE_CHARS = 16
  export function splitCues(text: string, maxChars?: number): string[]
  export function buildSrt(scenes: SubtitleScene[]): string
  ```
  `startSec` = `index × CLIP_SECONDS + LEAD_IN_SEC`, `durationSec` = 조정 후 나레이션 길이 (조립 단계에서 meta로부터 계산). 장면 안 큐 시간은 글자 수 비례 배분.

- [ ] **Step 1: 실패하는 테스트**

```ts
test('문장 끝(. ! ? 。)에서 먼저 자르고, 16자 넘으면 어절 경계에서 자른다', () => {
  expect(splitCues('토네이도는 따뜻한 공기와 차가운 공기가 만나 생깁니다. 회전은 바람 차이에서 옵니다.'))
    .toEqual(['토네이도는 따뜻한 공기와', '차가운 공기가 만나 생깁니다.', '회전은 바람 차이에서 옵니다.']);
});
test('공백 없는 16자 초과 단어는 강제로 자른다', ...);
test('큐는 장면 구간 안에 있고 겹치지 않으며, 마지막 큐가 장면 끝에 정확히 끝난다', ...);
test('SRT 형식: 1부터 번호, 00:00:15,300 --> 형식 타임코드, 큐 사이 빈 줄', () => {
  expect(buildSrt([{ text: '가나다', startSec: 15.3, durationSec: 2 }])).toBe('1\n00:00:15,300 --> 00:00:17,300\n가나다\n');
});
```

(첫 예시의 정확한 분할은 구현 규칙으로 결정됨 — "16자 이하로 채울 수 있는 만큼 어절을 붙인다(greedy)". 테스트 기대값은 이 규칙에 맞게 작성.)

- [ ] **Step 2: 실패 확인** — Expected: FAIL
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인** — Expected: PASS
- [ ] **Step 5: Commit** — `git commit -m "feat: 나레이션 타이밍 기반 SRT 생성"`

---

### Task 8: ffmpeg 조립 (정규화 · 이어붙이기 · 오디오 합성 · 자막 번인)

**Files:**
- Create: `src/ffmpeg.ts`
- Modify: `tests/helpers/fixtures.ts` (`makeTestClip(path, {width, height, durationSec, withAudio})` — ffmpeg lavfi `testsrc2`/`sine`로 생성)
- Test: `tests/ffmpeg.test.ts` (실제 ffmpeg 사용, 테스트당 timeout 60s)

**Interfaces:**
- Consumes: `Meta`/`readMeta`/`writeMeta`, `buildSrt`/`SubtitleScene`, `LEAD_IN_SEC`, `CLIP_SECONDS`, `FfmpegError`
- Produces:
  ```ts
  export interface ProbeResult { durationSec: number; width: number; height: number; hasAudio: boolean }
  export function probe(file: string): Promise<ProbeResult>
  export function runFfmpeg(args: string[], cwd: string): Promise<void>      // 실패 시 stderr 끝 20줄 담은 FfmpegError
  export interface AssembleOptions { font: string; bgVolume?: number /* 0.15 */ }
  export async function assemble(jobDir: string, opts: AssembleOptions): Promise<Meta>
  ```
  `assemble` 순서(모두 `cwd = jobDir`, 파일 인자는 **상대경로** — Windows 드라이브 콜론·한글·공백이 `subtitles=` 필터 인자에 들어가지 않게):
  1. 클립 정규화 → `work/NN.mp4`: `scale=720:1280:force_original_aspect_ratio=increase,crop=720:1280,fps=30`, 15초보다 짧으면 `tpad=stop_mode=clone`, 길면 `-t 15`; 오디오 없으면 `anullsrc` 무음 트랙 추가; 오디오 48kHz 스테레오 AAC
  2. 나레이션 트랙 → `narration.wav`: 장면별 `atempo=<tempo>`, `adelay=LEAD_IN_SEC`, `apad` 후 정확히 15초로 자르고 장면 순서로 concat
  3. `subtitles.srt` 쓰기 (`buildSrt`)
  4. 최종 → `video.mp4`: concat filter로 클립 연결, 배경음 `volume=bgVolume` + 나레이션 `amix`(normalize=0), `subtitles=subtitles.srt:force_style='FontName=<font>,FontSize=14,Outline=2,Alignment=2,MarginV=60'`, `libx264 yuv420p`, `aac`, `+faststart`
  5. `work/` 삭제, status `assembled`

- [ ] **Step 1: 실패하는 테스트** (임시 폴더 경로에 **공백과 한글** 포함: `mkdtemp(join(tmpdir(), '테스트 작업 '))`; meta는 Fake로 2장면 30초)

```ts
test('정상 클립 2개 → 720x1280, 30초±0.1, 오디오 있음, status assembled', async () => {
  const m = await assemble(dir, { font: 'Malgun Gothic' });
  const p = await probe(join(dir, 'video.mp4'));
  expect([p.width, p.height]).toEqual([720, 1280]); expect(p.durationSec).toBeCloseTo(30, 0); expect(p.hasAudio).toBe(true);
  expect(m.status).toBe('assembled');
  expect(existsSync(join(dir, 'narration.wav')) && existsSync(join(dir, 'subtitles.srt'))).toBe(true);
});
test('오디오 없는 클립, 1080x1920 클립, 8초 클립, 16초 클립이 섞여도 결과는 720x1280·장면당 15초', ...);
test('tempo 1.1 나레이션 장면도 narration.wav 길이가 정확히 장면수×15초', ...);
test('ffmpeg 실패(손상된 클립 파일)는 FfmpegError, meta status 그대로', ...);
test('완료 후 work/ 폴더가 남지 않는다', ...);
```

- [ ] **Step 2: 실패 확인** — Run: `npx vitest run tests/ffmpeg.test.ts` / Expected: FAIL
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인** — Expected: PASS
- [ ] **Step 5: 눈으로 확인** — 테스트 결과물 하나를 남겨(`KEEP_TEST_OUTPUT=1`) 재생: 한글 자막이 네모(□)로 깨지지 않고 하단 중앙에 보이는지
- [ ] **Step 6: Commit** — `git commit -m "feat: ffmpeg 클립 정규화, 오디오 합성, 자막 번인"`

---

### Task 9: CLI + 환경 점검 + 번들

**Files:**
- Create: `src/cli.ts`, `src/doctor.ts`, `dist/pipeline.js` (빌드 산출물, 커밋)
- Test: `tests/cli.test.ts`

**Interfaces:**
- Consumes: Task 1~8의 전부
- Produces: `export async function main(argv: string[], deps?: Partial<CliDeps>): Promise<number>` — `CliDeps = { makeGenerator(cfg): VideoGenerator; makeTts(cfg): TtsEngine; now(): Date; stdout(s: string): void; stderr(s: string): void }` (테스트에서 Fake 주입). 파일 끝에서 `process.exitCode = await main(process.argv.slice(2))`.

  서브커맨드 (성공 시 stdout에 JSON 한 줄):

  | 명령 | 동작 | 출력 |
  |---|---|---|
  | `doctor` | node ≥ 20, `ffmpeg`/`ffprobe`/`yutu` PATH 여부·버전, 설정 파일·API 키 유무 (키 값은 절대 출력 안 함) | `{node, ffmpeg, ffprobe, yutu, config: {exists, hasApiKey}}` |
  | `config set <key> <value>` | `saveConfig` (점 표기 `pricing.videoUsdPerSecond` 지원, 숫자 자동 변환) | `{ok: true}` |
  | `init --spec <file>` | 검증 → 작업 폴더 생성 → meta(draft, estimatedCostUsd) 저장 | `{jobDir, estimate}` |
  | `estimate --job <dir>` | 현재 클립 상태 기준 추정 | `CostEstimate` |
  | `generate --job <dir> [--allow-over-cap]` | Task 5 | `{status, actualCostUsd, clips}` |
  | `narrate --job <dir>` | Task 6 | `{status, narration}` |
  | `assemble --job <dir>` | Task 8 | `{status, video}` |
  | `produce --job <dir> [--allow-over-cap]` | generate → narrate → assemble, 앞 단계 완료 상태면 건너뜀 | `{status, video, actualCostUsd}` |
  | `record-upload --job <dir> --video-id <id> --synthetic <true\|false>` | meta.youtube 기록, status `uploaded` | `{url}` |

  설정이 필요한 명령(`generate/narrate/produce`)은 **가장 먼저** `loadConfig`를 호출한다.

- [ ] **Step 1: 실패하는 테스트**

```ts
test('설정 없이 produce → 종료 코드 2, stderr에 video-setup, 생성기 호출 0회', async () => { ... });
test('init: 잘못된 spec → 2, stderr JSON details에 모든 문제', ...);
test('init → produce (Fake 엔진, 실제 ffmpeg) → 0, video.mp4 존재, status assembled', ...);
test('produce: 상한 초과 → 3, 생성 0회; --allow-over-cap이면 진행', ...);
test('produce: 클립 실패 → 4, narrate/assemble 실행 안 됨, 업로드 정보 없음', ...);
test('produce 재실행: assembled 상태면 아무것도 다시 하지 않음', ...);
test('doctor 출력에 API 키 값이 들어가지 않는다', ...);
test('record-upload → meta.youtube.privacy "private", url "https://youtube.com/shorts/<id>"', ...);
test('알 수 없는 명령 → 2, 사용법 출력', ...);
```

- [ ] **Step 2: 실패 확인** — Expected: FAIL
- [ ] **Step 3: 구현** (인자 파싱은 `node:util`의 `parseArgs`)
- [ ] **Step 4: 통과 확인** — Run: `npx vitest run` / Expected: PASS
- [ ] **Step 5: 번들 확인** — Run: `npm run build && node dist/pipeline.js doctor` / Expected: JSON 출력, `ffmpeg` 버전 표시
- [ ] **Step 6: Commit** — `git add dist src tests && git commit -m "feat: pipeline CLI와 번들"`

---

### Task 10: YouTube 업로드 연결 (yutu MCP)

**Files:**
- Create: `.mcp.json`
- Conditional (Task 4 결론에서 yutu가 `containsSyntheticMedia`를 지원하지 **않을** 때만): `src/youtube-synthetic.ts`, CLI 명령 `mark-synthetic --video-id <id>`, `tests/youtube-synthetic.test.ts`

**Interfaces:**
- Consumes: Task 4의 yutu MCP 실행 명령·자격증명 경로·도구 이름
- Produces: `.mcp.json`의 서버 이름 `yutu` (스킬이 `mcp__yutu__*` 도구로 참조). 자격증명/토큰 경로는 `~/.video-pipeline/youtube/` 아래로 지정.
- (조건부) `export async function markSynthetic(videoId: string, tokenFile: string, fetchImpl?: typeof fetch): Promise<void>` — yutu 토큰 파일의 access token(만료면 refresh)으로 `PUT https://www.googleapis.com/youtube/v3/videos?part=status`에 기존 `status`를 유지한 채 `containsSyntheticMedia: true`, `privacyStatus: 'private'`. 테스트는 `fetchImpl` 주입으로 요청 본문·part 검증, 기존 `privacyStatus`를 공개로 바꾸지 않는지 확인.

- [ ] **Step 1: `.mcp.json` 작성** — Task 4에서 확인한 명령/환경변수로 `{"mcpServers": {"yutu": {...}}}`
- [ ] **Step 2: (조건부) `markSynthetic` 테스트 작성 → 실패 확인 → 구현 → 통과 확인**
- [ ] **Step 3: 실물 확인 (사용자 승인 후)** — Task 8 테스트 결과물(수 초짜리 더미 영상)을 yutu MCP로 비공개 업로드 → YouTube Studio에서 "비공개"·"변경되거나 합성된 콘텐츠: 예" 확인 → 영상 삭제
- [ ] **Step 4: Commit** — `git commit -m "feat: yutu MCP 업로드 연결"`

---

### Task 11: `/make-video` 스킬

**Files:**
- Create: `skills/make-video/SKILL.md`

**Interfaces:**
- Consumes: `node "${CLAUDE_PLUGIN_ROOT}/dist/pipeline.js" <명령>` (Task 9 표), `ROLE_PLAN`·`MAX_NARRATION_CHARS`·금지 패턴(Task 2 — 스킬 본문에 같은 규칙을 사람이 읽는 형태로 적는다), yutu MCP 도구(Task 10), `mark-synthetic`(조건부)

`superpowers:writing-skills`를 사용해 작성한다. SKILL.md가 반드시 담을 흐름(기획서 §2 그대로):

1. `doctor` 실행 → 실패 항목 있으면 `/video-setup` 안내 후 중단
2. 주제: 인자가 있으면 직접 입력 모드(`topicSource: manual`), 없으면 WebSearch + YouTube 인기 급상승(KR, yutu)으로 **5개** 제안 — 각 제안에 질문형 주제 / 지금 뜨는 이유 + 출처 링크 / 콘셉트 한 줄 → AskUserQuestion으로 선택
3. 길이: 15/30/45/60 중 선택, 기본 60
4. 개요(훅, 장면별 역할+장면 한 줄, 결론 한 줄 — 되묻지 않음) + 장면별 나레이션(1~2문장, 85자 이하, §4.3 금지 패턴) + 영어 영상 프롬프트(공통 `stylePrompt` + 장면별 카메라·조명) + 제목/설명(출처·URL 없음)/해시태그 작성
5. 핵심 주장마다 WebSearch로 확인, `sources`에 `{url, title, claim}` 기록. 확인 안 되는 주장은 개요에서 뺀다
6. `job.json`을 작업용 임시 경로에 쓰고 `init --spec` → 종료 코드 2면 details대로 고쳐 다시
7. **승인 화면**: 개요+나레이션, 장면별 프롬프트, 제목/설명/해시태그, 예상 비용(`estimate`)을 한 번에 보여주고 승인 / 수정 요청(→4) / 취소. 상한 초과면 그 사실을 강조하고 승인 시에만 `--allow-over-cap`
8. `produce --job` → 종료 코드 4면 실패 장면과 보존된 클립 위치를 알리고 **업로드하지 않음**, 3/5도 같은 방식으로 보고
9. yutu MCP로 `video.mp4` 비공개 업로드(제목·설명·해시태그, AI 생성 표시) → (조건부) `mark-synthetic` → `record-upload`
10. 결과 보고: 영상 URL, 실제 비용, 작업 폴더. "확인 후 YouTube Studio에서 직접 공개로 바꾸세요" 안내. 자동 공개 전환 금지.

- [ ] **Step 1: SKILL.md 작성** (frontmatter `name: make-video`, `description`은 "호기심 쇼츠 영상 만들기 요청 시" 트리거 문구, `argument-hint: [주제]`)
- [ ] **Step 2: 드라이런** — 로컬 플러그인으로 설치(`claude --plugin-dir .`)해 `/make-video 번개는 왜 지그재그로 칠까`를 승인 화면까지 진행 → 승인 화면에 §5의 4가지가 모두 있고, 나레이션이 금지 패턴을 안 쓰는지 확인 후 **취소**
- [ ] **Step 3: 전체 실행 (사용자 승인 후, 15초 영상 ≈ $1.1)** — 업로드까지 완료, `meta.json`에 §8 필드 모두 존재 확인
- [ ] **Step 4: Commit** — `git commit -m "feat: /make-video 스킬"`

---

### Task 12: `/video-setup` 설정 마법사 스킬

**Files:**
- Create: `skills/video-setup/SKILL.md`

**Interfaces:**
- Consumes: `doctor`, `config set` (Task 9), `.mcp.json`의 yutu 자격증명 경로 (Task 10)

SKILL.md 단계(기획서 §11 그대로, 각 단계 시작 전 `doctor`로 이미 된 항목은 건너뜀):
1. Node 버전 (≥ 20)
2. ffmpeg/ffprobe → 없으면 OS별 설치 안내 (Windows `winget install Gyan.FFmpeg`, macOS `brew install ffmpeg`)
3. yutu → 없으면 `winget` / `brew` / `go install` 안내 (정확한 패키지명은 Task 4 문서)
4. Gemini API 키: 사용자에게 `! node "<플러그인>/dist/pipeline.js" config set geminiApiKey <키>`를 직접 실행하도록 안내 — **키가 대화 기록에 남지 않게** Claude가 키를 받아 대신 입력하지 않는다
5. Google Cloud 콘솔: 프로젝트 생성 → YouTube Data API v3 활성화 → OAuth 동의 화면(외부, 테스트 사용자에 본인) → OAuth 클라이언트(데스크톱 앱) → JSON을 `~/.video-pipeline/youtube/client_secret.json`으로 저장. 화면별 안내 문구
6. yutu 브라우저 OAuth 로그인
7. 테스트: 클립 생성 없이 ffmpeg 더미 영상(5초)을 비공개 업로드 → 확인 → 삭제
8. 마지막에 `doctor` 전부 통과 확인

- [ ] **Step 1: SKILL.md 작성** (`superpowers:writing-skills` 사용)
- [ ] **Step 2: 확인** — `VIDEO_PIPELINE_HOME`을 빈 임시 폴더로 두고 `/video-setup`을 진행해 4·8단계가 동작하는지, 이미 설정된 환경에서는 1~6단계를 건너뛰는지 확인
- [ ] **Step 3: Commit** — `git commit -m "feat: /video-setup 설정 마법사"`

---

### Task 13: 플러그인 패키징

**Files:**
- Create: `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `LICENSE` (MIT), `README.md` (한국어: 설치, `/video-setup`, `/make-video`, 비용 안내, 각자 Google Cloud 프로젝트 필요)
- Modify: `.gitignore` (`scratch/` 포함 확인)

- [ ] **Step 1: 매니페스트 작성** — `plugin.json`: name `video-pipeline`, version `0.1.0`, description, license `MIT`. `marketplace.json`: 이 저장소 자체를 플러그인 소스로(`"source": "./"`)
- [ ] **Step 2: 설치 확인** — 별도 폴더에서 `/plugin marketplace add <이 저장소 로컬 경로>` → `/plugin install video-pipeline` → `/make-video`·`/video-setup`이 목록에 뜨고, `doctor`가 `${CLAUDE_PLUGIN_ROOT}/dist/pipeline.js`로 실행되는지
- [ ] **Step 3: 번들 최신 여부 점검** — Run: `npm run build && git diff --exit-code dist/` / Expected: 변경 없음 (소스와 번들 불일치 방지)
- [ ] **Step 4: Commit** — `git commit -m "chore: 플러그인 매니페스트, 라이선스, README"`

---

### Task 14: 공개 배포 (안정화 후, 사용자 결정 필요)

- [ ] **Step 1: 비밀 정보 점검** — Run: `git log -p | grep -iE "AIza|client_secret|refresh_token|ya29\."` / Expected: 출력 없음
- [ ] **Step 2: `docs/private/` 제외 확인, `docs/기획서.md`·plans를 공개해도 되는지 사용자에게 확인**
- [ ] **Step 3: 사용자 승인 후** GitHub 공개 저장소로 push, README의 `<owner>/<repo>` 갱신, 다른 계정/환경에서 `/plugin marketplace add <owner>/<repo>` 설치 확인
