# 외부 API 확인 결과 (2026-12-12)

공식 문서와 설치된 SDK(`@google/genai` 3.9.0)의 타입 정의를 기준으로 정리했다. **실제 호출 검증(클립 1개 생성)은 아직 하지 않았다.** 과금이 생기므로 사용자 승인 뒤 진행한다(아래 "미검증" 참고).

## 1. 영상 생성: Gemini Omni 1.2 Flash

- 출처: https://aistudio.google.com/docs/omni (ai.google.dev/gemini-api/docs/omni 에서 이동됨), https://aistudio.google.com/docs/pricing
- 모델 ID: `gemini-omni-1.2-flash` (`gemini-omni-1.1-flash`는 지원 종료, 1.2로 연결됨)
- 호출 방식: `generateVideos`가 아니라 **Interactions API** 사용
  ```ts
  const ai = new GoogleGenAI({ apiKey });
  const it = await ai.interactions.create({
    model: 'gemini-omni-1.2-flash',
    input: prompt,                                   // 또는 [{type:'image',data,mime_type},{type:'text',text}]
    response_format: { type: 'video', duration: '15s', aspect_ratio: '9:16', resolution: '720p' },
    background: true,                                // 오래 걸리므로 백그라운드 + 폴링
  });
  // ai.interactions.get(it.id) 로 status 'completed' | 'failed' | ... 확인
  // 결과: it.output_video.data (base64 mp4) → Buffer.from(data, 'base64')
  ```
- 길이: `'3s'`~`'15s'` 정수 초, 기본 `'10s'`. 15초 초과는 invalid argument → **클립 1개 = 15초 유지**
- 종횡비: `'9:16'` | `'16:9'`. 해상도: `360p` / `720p`(기본) / `1080p` / `4k`(업스케일)
- 참조 이미지: `input` 배열에 이미지 항목(최대 6장) → §13 "이전 클립 마지막 프레임 참조"에 사용 가능 (이번 범위에서는 구현하지 않음)
- 네거티브 프롬프트 파라미터 없음 → 프롬프트 안에 금지 문구로 넣는다 (`NO_TEXT_CLAUSE`)
- **오디오는 항상 같이 생성된다(끌 수 없음).** 프롬프트에 "No dialogue"를 넣고, 조립 단계에서 배경음을 0.15로 줄인다
- 단가(유료, 720p): 약 **$0.07/초** (출력 토큰 5,792개/초 × $12/1M). 기본값 0.07 유지
- 무료 등급 없음

## 2. TTS: Gemini 3.8 Flash TTS

- 출처: https://aistudio.google.com/docs/speech-generation
- 모델 ID: `gemini-3.8-flash-tts` (저가형 `gemini-3.8-flash-lite-tts`). 이전 `gemini-2.5-flash-preview-tts` 계열은 구버전
- 호출 방식: Interactions API (`@google/genai >= 2.24.0`)
  ```ts
  const it = await ai.interactions.create({
    model: 'gemini-3.8-flash-tts',
    input: text,
    response_format: { type: 'audio', mime_type: 'audio/wav' },
    speech_config: [{ voice: 'Kore' }],
  });
  Buffer.from(it.output_audio.data, 'base64'); // RIFF WAV, 24kHz mono 16bit
  ```
- 출력: 단건 요청은 `audio/wav`(RIFF 헤더 포함), 24 kHz·mono·16-bit. 스트리밍은 헤더 없는 `audio/l16` → 헤더가 없을 때만 `pcmToWav`로 감싼다
- 한국어 지원(입력 텍스트로 자동 감지). 기본 음성 30개(Kore, Puck, Charon …). 기본값 `Kore`
- 단가: 오디오 출력 $9/1M 토큰(2026년 말까지, 2027-01-01부터 $18), 오디오 25 토큰/초 → 15초 장면당 약 $0.004. 설정 기본값 `ttsUsdPerScene = 0.01`(여유 있게) 유지

## 3. 대체 백엔드 메모

- Gemini API의 Veo 3.1 preview 모델은 2026-10-22에 종료됨. 다른 백엔드(Kling 등)는 `VideoGenerator` 인터페이스로 나중에 추가

## 4. YouTube 업로드: yutu

- 출처: https://github.com/eat-pray-ai/yutu (README, cmd/video/insert.go, update.go, delete.go, list.go)
- 설치: Windows `winget install eat-pray-ai.yutu`, macOS `brew install yutu`, Go `go install github.com/eat-pray-ai/yutu@latest`, npm `npm i -g @eat-pray-ai/yutu`
- MCP 서버 실행: `yutu mcp`
- 자격증명: 기본 `~/.config/yutu/client_secret.json`, 토큰 `~/.config/yutu/youtube.token.json`. 환경변수 `YUTU_CREDENTIAL`, `YUTU_TOKEN`(경로·Base64·JSON)
- 로그인: `yutu auth --credential <client_secret.json 경로>` → 브라우저 동의
- 업로드 MCP 도구 `video-insert` (snake_case 인자)
  - 필수: `file`, `category_id`, `privacy` (`public`/`private`/`unlisted`)
  - 그 외: `title`, `description`, `tags`(기본값이 `["yutu🐰"]`이므로 **반드시 직접 지정**), `language`, `for_kids`, **`contains_synthetic_media` (bool, 기본 false)**, `notify_subscribers`, `output`(`json`/`yaml`/`silent`)
  - 결과: 업로드된 영상 리소스(영상 ID 포함)
- 수정 `video-update`(같은 `contains_synthetic_media` 있음), 삭제 `video-delete`(`ids` 배열), 목록 `video-list`(`chart: "mostPopular"`, `region_code: "KR"`, `max_results`)
- 카테고리: 과학/기술 = `28`, 교육 = `27`

## 결론

- (a) 기본값: `videoModel = gemini-omni-1.2-flash`, `ttsModel = gemini-3.8-flash-tts`, `ttsVoice = Kore`, `videoUsdPerSecond = 0.07`, `ttsUsdPerScene = 0.01`
- (b) **yutu가 `contains_synthetic_media`를 지원하므로 Task 10의 보조 스크립트(`mark-synthetic`)는 만들지 않는다.** 업로드할 때 `privacy: "private"`, `contains_synthetic_media: true`, `category_id: "28"`, `tags`를 직접 지정한다
- (c) Omni 클립에는 항상 오디오가 있지만, 길이·해상도가 어긋나거나 오디오가 없는 경우에 대비한 Task 8 정규화는 그대로 둔다
- (d) 트렌드 탐색의 "YouTube 인기 급상승(KR)"은 yutu `video-list`(`chart=mostPopular`, `region_code=KR`)로 한다

## 미검증 (사용자 승인 후 실제 호출로 확인)

- `background: true` + `interactions.get` 폴링이 영상 생성에서 실제로 동작하는지, 응답의 `output_video.data` 위치
- 실제 클립의 해상도·길이·오디오 트랙 (`ffprobe`)
- TTS 응답이 실제로 RIFF WAV인지

### 4-1. 실사용 확인 (2026-12-12, yutu 0.11.2, Windows)

- **MCP 쓰기 도구는 Claude Code에서 실패한다.** `video-insert` 호출 시 yutu가 확인용 elicitation을 보내는데 Claude Code가 `Invalid elicitation request`로 거부한다. CLI는 같은 확인을 `--yes`로 건너뛴다. → 업로드·삭제는 CLI(`pipeline upload`, `upload-test`, `src/youtube.ts`)로 한다. MCP는 읽기 도구(`video-list`)만 쓴다.
- Windows에서 `--file`에 절대 경로를 주면 `path escapes from parent`로 거부된다(YUTU_ROOT 안이라도). `YUTU_ROOT`=홈, cwd=홈, 홈 기준 상대 경로로 넘긴다.
- npm 설치본은 `yutu.cmd`(cmd.exe 경유)라 임의 문자열 인자가 안전하지 않다. 셸 없이 `node <prefix>/node_modules/@eat-pray-ai/yutu/bin/yutu`로 실행한다.
- 업로드 응답(`--output json`)의 `id`가 영상 ID, `status.privacyStatus`·`status.containsSyntheticMedia`로 결과를 확인할 수 있다.
