---
name: make-video
description: 호기심을 자극하는 과학·자연·기술 주제로 15~60초 세로 YouTube 쇼츠를 AI로 만들어 비공개 업로드한다. "쇼츠 만들어줘", "영상 만들어줘", "/make-video [주제]" 요청 시 사용.
argument-hint: "[주제 (생략하면 트렌드 기반 5개 제안)]"
---

# /make-video — 호기심 쇼츠 만들기

주제 결정 → 길이 → 개요·사실 검증 → **승인** → 생성 → 비공개 업로드까지 한 흐름으로 진행한다.
비용이 드는 단계(생성)는 반드시 사용자 승인 뒤에만 실행한다. 공개 전환은 절대 하지 않는다.

## 준비

CLI 경로: 처음에 이 스킬 폴더 기준 `../../dist/pipeline.js`의 **절대 경로**를 한 번 확인한다. `${CLAUDE_PLUGIN_ROOT}/dist/pipeline.js`와 같은 파일이다. Bash 호출 사이에는 쉘 변수가 남지 않는다. 그래서 아래에서 `<CLI>`라고 쓴 곳에는 **매번 그 절대 경로를 직접 써넣는다.**

모든 명령은 `node "<CLI>" <명령>`으로 실행하며, 성공하면 stdout에 JSON 한 줄을 낸다. 실패하면 stderr에 `{"error","message","details"}`를 내고 종료 코드로 원인을 알린다.

| 종료 코드 | 의미 | 할 일 |
|---|---|---|
| 0 | 성공 | 다음 단계 |
| 2 | 입력·설정 오류 | `details`대로 job.json을 고치거나 `/video-setup` 안내 |
| 3 | 비용 상한 초과 | 사용자에게 금액을 보여주고 확인받은 경우에만 `--allow-over-cap` |
| 4 | 클립 생성 실패 | 중단. 업로드하지 않음 |
| 5 | 후처리 실패 (나레이션 너무 김, ffmpeg) | 나레이션을 줄이거나 오류 보고 |
| 6 | 같은 작업 폴더를 다른 실행이 처리 중 | 앞 실행이 끝나기를 기다린다 (새로 실행하지 않는다) |
| 7 | YouTube 업로드·삭제 실패 | 메시지를 그대로 보고하고 멈춘다 |
| 1 | 그 밖의 오류 (네트워크, TTS 응답 이상 등) | 메시지를 그대로 보고하고 멈춘다 |

## 1. 환경 점검

`node "<CLI>" doctor` → `ok`가 false면 빠진 항목(`nodeOk`, `ffmpeg`, `ffprobe`, `yutu`, `config.hasApiKey`, `youtube.clientSecret`, `youtube.token`)을 알려주고 **`/video-setup`을 먼저 실행하라고 안내한 뒤 멈춘다.**

## 2. 주제 결정

- **인자가 있으면** 직접 입력 모드: 그 주제를 그대로 쓴다 (`topicSource: "manual"`). 질문형이 아니면 "왜/어떻게" 질문 형태로 다듬어 확인받는다.
- **인자가 없으면** 제안 모드 (`topicSource: "suggested"`):
  1. WebSearch로 최근 1~2주 한국 뉴스·화제(과학, 날씨, 우주, 기술, 생활 현상)를 찾는다.
  2. yutu MCP의 `video-list` 도구로 KR 인기 급상승을 본다: `chart: "mostPopular"`, `region_code: "KR"`, `max_results: 20`.
  3. 둘을 바탕으로 "왜 그럴까?" 형태의 호기심 질문 **5개**를 만든다. 정치·사고 피해자·특정 인물 비방 같은 민감 주제는 뺀다.
  4. 각 제안마다 다음 세 가지를 보여준다.
     - 질문형 주제
     - 지금 뜨는 이유와 근거 출처 링크
     - 영상 콘셉트 한 줄
  5. AskUserQuestion으로 고르게 한다(5개 중 4개만 옵션에 넣을 수 있으면 나머지는 본문에 보여주고 "Other"로 받는다).

## 3. 길이 선택

AskUserQuestion: 60초(기본, 추천) / 45초 / 30초 / 15초. 장면(클립) 수 = 길이 ÷ 15.

| 길이 | 장면 role 순서 |
|---|---|
| 15초 | `hook` (질문 + 핵심 답) |
| 30초 | `intro` → `principle` (원리·정리) |
| 45초 | `intro` → `principle` → `conclusion` |
| 60초 | `intro` → `principle` → `analogy` → `conclusion` |

## 4. 개요·나레이션·프롬프트 작성

**개요 수준까지만 쓴다. 긴 대본을 쓰지 않는다.**

- `hook`: 주제 질문 한 줄
- 장면별 `description`: 보여줄 장면 한 줄
- `conclusion`: 질문에 대한 답 한 줄. 시청자에게 되묻지 않는다.
- 장면별 `narration`: 1~2문장, 85자 이하, 사실 설명 위주. 15초 안에 읽히는 분량이다.
  - **금지**:
    - 시청자에게 질문하기("여러분의 생각은?", "~않나요?")
    - 구독·좋아요·댓글·알림 유도
    - 과장된 감탄("!!", "대박")
    - 유치한 마무리 멘트
    - 마지막 장면을 질문으로 끝내기
- `stylePrompt` (영어): 모든 장면이 공유하는 화풍·조명·색감 한 문장. 예: `Photorealistic documentary style, soft natural lighting, muted cinematic color grade, smooth slow camera moves.`
- 장면별 `prompt` (영어): 피사체, 카메라 움직임, 조명. 글자·자막·사람 말소리는 넣지 않는다. 금지 문구(텍스트 없음, 대사 없음)는 CLI가 자동으로 붙인다.
- `title`: 호기심 유발형 질문 제목 (한국어, 100자 이하, `<` `>` 금지)
- `description`: 2~3문장 요약. **URL·출처를 넣지 않는다.**
- `hashtags`: `#shorts` + 주제 태그 3~5개
- `slug`: 영어 소문자·하이픈 (예: `tornado-spin`)

## 5. 사실 검증

개요와 나레이션의 핵심 주장마다 WebSearch로 신뢰할 만한 출처(기상청·NASA·대학·백과사전·주요 언론)를 찾는다.
- `sources`에 `{ "url", "title", "claim" }`으로 기록한다 (최소 1개, 핵심 주장마다 1개 권장).
- 확인되지 않는 주장은 개요에서 빼거나 고친다.

## 6. job.json 작성과 검증

현재 폴더의 `output/_drafts/job-<slug>.json`에 아래 형식으로 쓴다.

```json
{
  "topic": "토네이도는 왜 회오리 모양으로 돌까",
  "topicSource": "suggested",
  "slug": "tornado-spin",
  "durationSec": 60,
  "hook": "토네이도는 왜 회오리 모양으로 돌까?",
  "conclusion": "높이에 따라 다른 바람이 공기를 굴리고, 상승기류가 그 회전을 세우기 때문입니다.",
  "stylePrompt": "Photorealistic documentary style, ...",
  "scenes": [
    { "role": "intro", "description": "...", "narration": "...", "prompt": "..." }
  ],
  "title": "토네이도는 왜 회오리 모양으로 돌까?",
  "description": "...",
  "hashtags": ["#shorts", "#과학", "#토네이도"],
  "sources": [{ "url": "https://...", "title": "...", "claim": "..." }]
}
```

`node "<CLI>" init --spec output/_drafts/job-<slug>.json` → `{ jobDir, estimate }`.
종료 코드 2면 `details`의 문제를 모두 고쳐 다시 `init`한다.

## 7. 승인 화면 (비용 발생 전, 한 번에 보여주기)

아래를 한 메시지에 모두 보여준다.
1. 개요: 훅, 장면별 역할과 장면 설명, 결론
2. 장면별 나레이션
3. 장면별 영상 프롬프트 (공통 `stylePrompt` 포함)
4. 제목, 설명, 해시태그
5. 예상 비용: `estimate.totalUsd` (클립 N개 × 15초 × 단가 + TTS). `estimate.exceedsCap`이 true면 **상한($`capUsd`) 초과를 강조**한다.
6. 사실 검증 출처 목록

그다음 AskUserQuestion: **승인** / **수정 요청** / **취소**
- 수정 요청 → 4단계로 돌아가 고친 뒤 새 job.json으로 `init`(새 작업 폴더가 생긴다)부터 다시 진행
- 취소 → 작업 폴더 위치만 알리고 끝낸다
- 상한 초과인데 승인 → 사용자가 금액을 보고 승인한 것이므로 다음 단계에 `--allow-over-cap`을 붙인다

## 8. 생성

`node "<CLI>" produce --job "<jobDir>"`를 **Bash의 `run_in_background: true`로 실행**하고 완료 알림을 기다린다. 클립 하나에 몇 분씩 걸려서 60초 영상은 10분을 넘길 수 있다. 기다리는 동안 같은 명령을 또 실행하지 않는다(잠금 때문에 종료 코드 6이 난다).

- 중간에 끊겼거나 클립 하나가 "아직 끝나지 않았습니다"로 멈췄다면 같은 명령을 다시 실행하면 된다. 이미 만든 클립은 건너뛴다. 진행 중이던 작업은 새로 만들지 않고 이어서 받아오므로 **다시 과금되지 않는다.**

- 0 → `{ status: "assembled", video, actualCostUsd }`
- 4 → 몇 번째 클립이 왜 실패했는지, 성공한 클립이 `<jobDir>/clips/`에 남아 있다는 것을 알리고 **여기서 끝낸다. 업로드하지 않는다.** 자동으로 다시 시도하지 않는다.
- 5 → 나레이션이 너무 긴 장면이면 그 장면 나레이션을 줄이는 수정안을 제시한다(승인 화면부터 다시)
- 3 → 승인 화면에서 금액을 다시 보여주고 확인받는다

## 9. 비공개 업로드

`node "<CLI>" upload --job "<jobDir>"` 한 번으로 끝난다. yutu CLI로 `video.mp4`를 올리고 `meta.json`에 기록까지 한다.
- 제목·설명(+해시태그)·태그(`#` 제거)는 job spec에서 가져온다. 카테고리 28, **항상 비공개, 항상 AI 생성 표시**, 아동용 아님, 한국어, 구독자 알림 끔으로 고정이다.
- **yutu MCP의 `video-insert`는 쓰지 않는다.** 확인 요청(elicitation)을 Claude Code가 거부해서 실패한다.
- 작업 폴더는 홈 폴더 아래 있어야 한다(yutu 파일 접근 제한).

- 0 → `{ url, videoId, privacy, containsSyntheticMedia }`. `privacy`가 `private`가 아니거나 `containsSyntheticMedia`가 false면 사용자에게 YouTube Studio에서 확인하라고 강조한다.
- 7 → 업로드 실패(할당량 초과 `quotaExceeded`, 인증 401/403 등). 메시지를 그대로 알리고 `video.mp4` 위치를 알려준다. 인증 오류면 `/video-setup` 6단계를 안내한다. 자동으로 다시 시도하지 않는다.
- 2 → 이미 업로드된 작업(중복 업로드 방지)이거나 아직 완성 전이다. 메시지대로 안내한다.

## 10. 결과 보고

- 영상 URL (`upload`가 준 `url`)과 "비공개" 상태
- 실제 비용 `actualCostUsd`
- 작업 폴더 (`video.mp4`, `meta.json` 위치)
- "YouTube Studio에서 확인한 뒤 직접 공개로 바꿔 주세요." — 공개 전환은 대신 하지 않는다.
