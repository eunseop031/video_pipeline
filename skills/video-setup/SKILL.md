---
name: video-setup
description: 쇼츠 파이프라인(/make-video)을 처음 쓰기 전 환경을 설정한다 — Node·ffmpeg·yutu 설치 확인, Gemini API 키 저장, YouTube OAuth 연결, 테스트 업로드. "/video-setup", "영상 파이프라인 설정" 요청 시나 /make-video의 doctor 점검이 실패했을 때 사용.
---

# /video-setup — 설정 마법사

각 단계 전에 `node "<CLI>" doctor`로 상태를 확인하고 **이미 된 단계는 건너뛴다.**
CLI 경로: 처음에 이 스킬 폴더 기준 `../../dist/pipeline.js`의 **절대 경로**를 한 번 확인한다. `${CLAUDE_PLUGIN_ROOT}/dist/pipeline.js`와 같은 파일이다. Bash 호출 사이에는 쉘 변수가 남지 않으므로, 아래 `<CLI>`에는 매번 그 절대 경로를 직접 써넣는다.

`doctor` 출력 필드는 다음과 같다.
- `nodeOk`, `node`
- `ffmpeg`, `ffprobe`, `yutu`: 버전 문자열, 없으면 `null`
- `config.exists`, `config.hasApiKey`, `config.dir`
- `youtube.clientSecret`, `youtube.token`, `youtube.dir` (yutu 자격증명 폴더)

처음에 남은 단계를 목록으로 보여주고 시작한다.

## 1. Node.js (≥ 20)

`nodeOk`가 false면 https://nodejs.org 에서 LTS 설치를 안내하고 멈춘다(이 CLI 자체가 Node로 돈다).

## 2. ffmpeg / ffprobe

둘 중 하나라도 `null`이면 OS에 맞게 안내한다.
- Windows: `winget install Gyan.FFmpeg` → 새 터미널을 열어야 PATH가 적용된다
- macOS: `brew install ffmpeg`
- Linux: 배포판 패키지 관리자 (`sudo apt install ffmpeg` 등)

설치 후 다시 `doctor`로 확인한다.

## 3. yutu (YouTube CLI + MCP 서버)

`yutu`가 `null`이면 안내한다.
- Windows: `winget install eat-pray-ai.yutu`
- macOS: `brew install yutu`
- 그 외: `go install github.com/eat-pray-ai/yutu@latest` 또는 `npm i -g @eat-pray-ai/yutu`

설치 후 **Claude Code를 다시 시작**해야 플러그인의 yutu MCP 서버가 연결된다고 알린다.

## 4. Gemini API 키

`config.hasApiKey`가 false면:
1. https://aistudio.google.com/apikey 에서 키를 만들라고 안내한다. 영상 생성은 유료 등급이 필요하므로 결제 설정도 해야 한다고 알린다.
2. **키를 이 대화에 붙여넣지 말라고 먼저 말한다.** Claude Code의 `!` 명령도 명령과 출력이 대화 기록에 남으므로 쓰지 않는다.
3. 사용자에게 **Claude Code 밖의 별도 터미널**(PowerShell 또는 터미널 앱)을 열어 아래 명령을 실행하라고 안내한다. `<CLI>`는 확인한 절대 경로로 채워서 보여준다.
   ```
   node "<CLI>" config set-key
   ```
   프롬프트가 나오면 키를 붙여넣고 Enter를 누른다. 입력한 내용은 화면에 표시되지 않는다.
   Claude는 키를 받아 대신 입력하지 않는다. 사용자가 실수로 키를 대화에 붙여넣었다면 그 키를 다시 말하지 말고, 키를 폐기한 뒤 새로 발급받아 위 방법으로 저장하라고 권한다.
4. `doctor`로 `hasApiKey: true`를 확인한다(키 값은 출력되지 않는다).

## 5. Google Cloud: YouTube Data API + OAuth 클라이언트

`youtube.clientSecret`이 false면 화면별로 안내한다. 각자 자기 Google Cloud 프로젝트를 쓴다(공용 심사 불필요, 비용 각자 부담).
1. https://console.cloud.google.com/projectcreate → 프로젝트 만들기 (예: `my-shorts`)
2. **API 및 서비스 → 라이브러리** → "YouTube Data API v3" 검색 → **사용**
3. **API 및 서비스 → OAuth 동의 화면**(Google Auth Platform) → 대상 **외부** → 앱 이름·이메일 입력 → **테스트 사용자**에 업로드할 YouTube 계정 이메일 추가
4. **클라이언트 → 클라이언트 만들기** → 유형 **데스크톱 앱** → 만들기 → **JSON 다운로드**
5. 받은 파일을 `doctor`의 `youtube.dir` 폴더에 `client_secret.json` 이름으로 저장 (기본 `~/.config/yutu/`, Windows는 `%USERPROFILE%\.config\yutu\`)

참고: 심사(audit)를 받지 않은 프로젝트에서 API로 올린 영상은 비공개로 고정된다. 이 파이프라인은 원래 비공개로 올리므로 문제없다.

## 6. YouTube 로그인 (브라우저 OAuth)

`youtube.token`이 true면 건너뛴다.

사용자가 직접 실행하게 한다. `<dir>`은 `doctor`의 `youtube.dir`을 슬래시(`/`)로 바꿔 채운다(예: `C:/Users/me/.config/yutu`).
```
! cd <dir>; yutu auth -c client_secret.json -t youtube.token.json
```
yutu는 파일 접근을 현재 폴더(`YUTU_ROOT`) 안으로 제한하므로 **자격증명 폴더 안에서** 실행해야 한다. `~`나 다른 폴더 기준 경로를 주면 `illegal base64 data` 오류가 난다. `-t`를 빼면 토큰이 현재 폴더에 저장되니 꼭 넣는다. `;`는 bash·PowerShell 양쪽에서 동작한다.
브라우저에서 테스트 사용자로 추가한 계정으로 로그인하고 권한을 허용한다. "액세스 차단됨: 인증 절차를 완료하지 않음"이 나오면 그 계정이 OAuth 대상 화면의 **테스트 사용자**에 없는 것이다(5-3단계).
플러그인의 yutu MCP 서버는 `scripts/yutu-mcp.mjs` 래퍼가 `YUTU_ROOT`=홈, 자격증명=이 폴더의 절대 경로로 띄운다. 업로드할 영상 파일은 홈 폴더 아래에 있어야 한다.
"확인되지 않은 앱" 경고가 나오면 **고급 → (앱 이름)(으)로 이동**을 누르면 된다(본인 프로젝트이므로 안전).

## 7. 테스트 업로드 (영상 생성 비용 없음)

1. ffmpeg로 5초짜리 더미 영상을 만든다. **홈 폴더 아래**(임시·작업 폴더 등)에 만들어야 한다(yutu 파일 접근 제한).
   ```
   ffmpeg -y -f lavfi -i testsrc2=size=720x1280:rate=30:duration=5 -f lavfi -i anullsrc=r=48000:cl=stereo -t 5 -c:v libx264 -pix_fmt yuv420p -c:a aac <임시폴더>/setup-test.mp4
   ```
2. 사용자에게 "비공개 테스트 영상을 올렸다가 바로 지운다"고 한 줄 알리고 실행한다.
   ```
   node "<CLI>" upload-test --file <임시폴더>/setup-test.mp4
   ```
   yutu CLI로 비공개·AI 생성 표시 업로드를 하고 같은 영상을 바로 삭제한다. yutu MCP의 `video-insert`/`video-delete`는 쓰지 않는다(확인 요청을 Claude Code가 거부해서 실패한다).
3. `{ videoId, privacy: "private", containsSyntheticMedia: true, deleted: true }`가 나오면 성공이다. 더미 파일을 지운다.
   - 종료 코드 7이고 `details.videoId`가 있으면 업로드는 됐지만 삭제가 실패한 것이다. 그 ID를 알려주고 YouTube Studio에서 직접 지우라고 안내한다.
4. 실패하면(종료 코드 7) 메시지별로 대응한다.
   - 401/403: 6단계 다시. 테스트 사용자 등록을 확인한다.
   - `quotaExceeded`: 하루 할당량을 다 쓴 상태이므로 내일 다시 시도한다.
   - API not enabled: 5-2단계를 확인한다.

## 8. 마무리

`doctor`의 `ok: true`를 확인하고 다음을 알린다.
- 이제 `/make-video` 또는 `/make-video <주제>`로 시작하면 된다.
- 비용: 60초 영상 약 $4.2 (설정값 `pricing.videoUsdPerSecond` 0.07 기준). 1개당 상한은 $10이다. 바꾸려면 `config set costCapUsd <금액>`을 쓴다.
- YouTube 업로드 할당량: 하루 약 6개.
