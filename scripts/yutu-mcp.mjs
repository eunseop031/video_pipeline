#!/usr/bin/env node
// yutu MCP 서버 실행 래퍼.
// yutu는 파일 접근을 YUTU_ROOT(기본: 현재 폴더) 안으로 제한하고, 자격증명 경로도 그 기준으로 푼다.
// MCP 서버는 Claude Code의 작업 폴더에서 뜨므로, 홈 폴더를 루트로 하고 자격증명을 절대 경로로 넘긴다.
// Windows에서는 백슬래시 절대 경로여야 해서 path.join으로 만든다.
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';

const home = homedir();
const dir = process.env.VIDEO_PIPELINE_YUTU_DIR || join(home, '.config', 'yutu');
const env = {
  ...process.env,
  YUTU_ROOT: process.env.YUTU_ROOT || home,
  YUTU_CREDENTIAL: process.env.YUTU_CREDENTIAL || join(dir, 'client_secret.json'),
  YUTU_CACHE_TOKEN: process.env.YUTU_CACHE_TOKEN || join(dir, 'youtube.token.json'),
};

// Windows: npm이 설치한 yutu.cmd는 셸을 거쳐야 실행된다 (고정 문자열이라 안전)
const child =
  process.platform === 'win32'
    ? spawn('yutu mcp', { stdio: 'inherit', env, windowsHide: true, shell: true })
    : spawn('yutu', ['mcp'], { stdio: 'inherit', env });
child.on('error', (e) => {
  process.stderr.write(`yutu 실행 실패: ${e.message} (설치·PATH 확인)\n`);
  process.exit(1);
});
child.on('exit', (code, signal) => process.exit(signal ? 1 : (code ?? 0)));
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => child.kill(s));
