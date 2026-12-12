# video-pipeline — 호기심 쇼츠 자동 생성

Claude Code 플러그인이다. "토네이도는 왜 회오리 모양으로 돌까" 같은 호기심형 주제로 **15~60초 세로(9:16) YouTube 쇼츠**를 AI로 만들고, **비공개로** 업로드한다. 공개 전환은 직접 한다.

```
/make-video                       → 트렌드 기반 주제 5개 제안 → 선택
/make-video 번개는 왜 지그재그로 칠까  → 직접 입력한 주제로 진행
```

흐름: 주제 → 길이(15/30/45/60초) → 개요·나레이션·사실 검증 → **승인(예상 비용 표시)** → 클립 생성 → TTS 나레이션·자막 합성 → 비공개 업로드 (AI 생성 표시 켬)

## 설치

```
/plugin marketplace add eunseop031/video_pipeline
/plugin install video-pipeline@video-pipeline
```

설치 후 **`/video-setup`** 을 실행한다. 아래 항목을 차례로 확인하고 안내한다.

- Node.js 20 이상
- ffmpeg / ffprobe (시스템 설치본)
- [yutu](https://github.com/eat-pray-ai/yutu): YouTube CLI 겸 MCP 서버
- Gemini API 키 (유료 등급): `~/.video-pipeline/config.json`에 저장
- 자기 Google Cloud 프로젝트의 YouTube Data API v3와 OAuth 클라이언트(데스크톱 앱): `~/.config/yutu/`에 저장
- 더미 영상으로 비공개 업로드 테스트(업로드 후 삭제)

## 비용 (2026-12 기준)

| 항목 | 단가 | 60초 영상 |
|---|---|---|
| 영상 (Gemini Omni 1.2 Flash, 720p) | 약 $0.07/초 | 약 $4.20 |
| 나레이션 (Gemini 3.8 Flash TTS) | 장면당 약 $0.01 이하 | 약 $0.04 |

- 영상 1개당 상한은 **$10**이다. 상한을 넘을 것으로 예상되면 생성 전에 멈추고 확인을 받는다.
- 단가와 상한은 설정에서 바꿀 수 있다.
  ```
  node dist/pipeline.js config set pricing.videoUsdPerSecond 0.07
  node dist/pipeline.js config set costCapUsd 10
  ```
- 클립이 하나라도 실패하면 즉시 중단하고 다시 시도하지 않으며, 업로드도 하지 않는다. 성공한 클립은 남겨 두고, 다시 실행하면 그 클립은 건너뛴다(중복 과금 없음).
- YouTube 업로드 할당량은 하루 약 6개(10,000 unit ÷ 1,600)다.
- 비용은 사용자 각자의 Google Cloud 프로젝트에 청구된다.

## 결과물

```
output/20261212_1430_tornado-spin/
├── clips/01.mp4 …     생성된 원본 클립
├── narration/         장면별 TTS
├── narration.wav
├── subtitles.srt
├── video.mp4          최종본
└── meta.json          주제·개요·나레이션·프롬프트·사실검증 출처·비용·YouTube ID
```

## CLI (스킬이 내부에서 사용)

`node dist/pipeline.js <명령>`: `doctor`, `config set-key`(API 키, 화면에 표시 안 함), `config set`, `init`, `estimate`, `narrate`, `generate`, `assemble`, `produce`, `record-upload`.
결과는 JSON으로 출력한다. 종료 코드는 다음과 같다.

| 코드 | 의미 |
|---|---|
| 2 | 입력·설정 오류 |
| 3 | 비용 상한 초과 |
| 4 | 클립 생성 실패 |
| 5 | 후처리 실패 |
| 6 | 같은 작업 폴더를 다른 실행이 처리 중 |

## 개발

```
npm install
npm test          # vitest (ffmpeg 필요)
npm run typecheck
npm run build     # dist/pipeline.js (커밋한다 — 플러그인 설치 시 빌드 없이 실행)
```

외부 API 확인 결과: `docs/notes/api-findings.md` · 기획서: `docs/기획서.md`

## 라이선스

MIT
