// yutu CLI로 YouTube 업로드·삭제.
// yutu MCP 서버의 쓰기 도구(video-insert 등)는 확인용 elicitation을 보내는데 Claude Code가 그 형식을 거부해
// 호출이 실패한다. 그래서 업로드는 CLI(--yes)로 한다.
// - yutu는 파일 접근을 YUTU_ROOT 안으로 제한하고, Windows에서는 절대 경로를 "path escapes from parent"로 거부한다.
//   → YUTU_ROOT=홈, cwd=홈, 파일은 홈 기준 상대 경로로 넘긴다.
// - Windows npm 설치본(yutu.cmd)은 cmd.exe를 거치므로 제목·설명 같은 임의 문자열을 넘기면 해석이 깨진다.
//   → 셸 없이 실행한다 (yutu.exe 직접, 또는 node + npm 패키지의 bin/yutu).
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { yutuDir } from './doctor.js';
import { ConfigError, UploadError } from './errors.js';
import type { JobSpec } from './job.js';

export interface YutuResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** yutu를 args로 실행한다 (셸 없음). env·cwd는 호출자가 정한다 */
export type YutuRunner = (args: string[], opts: { cwd: string; env: NodeJS.ProcessEnv }) => Promise<YutuResult>;

export interface UploadInput {
  /** 업로드할 파일 절대 경로 (홈 폴더 아래) */
  file: string;
  title: string;
  description: string;
  tags: string[];
}

export interface UploadResult {
  videoId: string;
  privacy: string;
  containsSyntheticMedia: boolean;
}

export const CATEGORY_SCIENCE_TECH = '28';

/** job spec → 업로드 메타데이터 */
export function uploadInputOf(spec: JobSpec, file: string): UploadInput {
  return {
    file,
    title: spec.title,
    description: `${spec.description}\n\n${spec.hashtags.join(' ')}`,
    tags: spec.hashtags.map((h) => h.replace(/^#/, '')),
  };
}

/** 홈 기준 상대 경로 (홈 밖이면 ConfigError) */
export function homeRelative(file: string, home = homedir()): string {
  const rel = relative(home, file);
  if (!rel || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) {
    throw new ConfigError(`업로드할 파일은 홈 폴더(${home}) 아래 있어야 합니다: ${file}`);
  }
  return rel.split(sep).join('/');
}

/** yutu 태그 플래그는 쉼표로 나눠 읽으므로 쉼표·따옴표를 뺀다 */
function cleanTag(t: string): string {
  return t.replace(/[,"]/g, ' ').trim();
}

export function insertArgs(input: UploadInput, relFile: string): string[] {
  const tags = input.tags.map(cleanTag).filter(Boolean);
  if (tags.length === 0) throw new ConfigError('태그가 비어 있습니다 (비우면 yutu 기본 태그가 붙습니다).');
  // 값이 '-'로 시작해도 플래그로 오인되지 않게 --flag=value 형태로 넘긴다
  return [
    'video', 'insert',
    `--file=${relFile}`,
    `--title=${input.title}`,
    `--description=${input.description}`,
    `--tags=${tags.join(',')}`,
    `--categoryId=${CATEGORY_SCIENCE_TECH}`,
    '--privacy=private',
    '--containsSyntheticMedia=true',
    '--forKids=false',
    '--language=ko',
    '--notifySubscribers=false',
    '--output=json',
    '--yes',
  ];
}

export function yutuEnv(home = homedir(), dir = yutuDir()): NodeJS.ProcessEnv {
  return {
    ...process.env,
    YUTU_ROOT: home,
    YUTU_CREDENTIAL: join(dir, 'client_secret.json'),
    YUTU_CACHE_TOKEN: join(dir, 'youtube.token.json'),
  };
}

/** stdout에서 JSON 객체를 꺼낸다 (앞뒤에 다른 줄이 있어도) */
function parseJsonObject(stdout: string): Record<string, unknown> | null {
  const start = stdout.indexOf('{');
  const end = stdout.lastIndexOf('}');
  if (start < 0 || end < start) return null;
  try {
    return JSON.parse(stdout.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function failMessage(r: YutuResult): string {
  return (r.stderr || r.stdout).trim().split(/\r?\n/).slice(0, 5).join('\n') || `종료 코드 ${r.code}`;
}

export async function uploadVideo(input: UploadInput, run: YutuRunner, home = homedir()): Promise<UploadResult> {
  const rel = homeRelative(input.file, home);
  const r = await run(insertArgs(input, rel), { cwd: home, env: yutuEnv(home) });
  if (r.code !== 0) throw new UploadError(`업로드 실패: ${failMessage(r)}`, { code: r.code });
  const obj = parseJsonObject(r.stdout);
  const id = obj?.id;
  if (typeof id !== 'string' || !/^[\w-]+$/.test(id)) {
    throw new UploadError('업로드 응답에서 영상 ID를 찾지 못했습니다. YouTube Studio에서 업로드 여부를 확인하세요.', {
      stdout: r.stdout.slice(0, 500),
    });
  }
  const status = (obj?.status ?? {}) as { privacyStatus?: string; containsSyntheticMedia?: boolean };
  return { videoId: id, privacy: status.privacyStatus ?? 'unknown', containsSyntheticMedia: status.containsSyntheticMedia === true };
}

export async function deleteVideo(videoId: string, run: YutuRunner, home = homedir()): Promise<void> {
  if (!/^[\w-]+$/.test(videoId)) throw new ConfigError(`잘못된 영상 ID: ${videoId}`);
  const r = await run(['video', 'delete', `--ids=${videoId}`, '--yes'], { cwd: home, env: yutuEnv(home) });
  if (r.code !== 0) throw new UploadError(`영상 삭제 실패 (${videoId}): ${failMessage(r)}`, { code: r.code, videoId });
}

/** 셸 없이 실행할 yutu 명령 [실행 파일, ...앞 인자]. 못 찾으면 null */
export function resolveYutu(env: NodeJS.ProcessEnv = process.env, platform = process.platform): string[] | null {
  if (platform !== 'win32') return ['yutu'];
  const dirs = (env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean);
  for (const d of dirs) {
    const exe = join(d, 'yutu.exe');
    if (existsSync(exe)) return [exe];
    // npm 전역 설치: <prefix>\yutu.cmd → <prefix>\node_modules\@eat-pray-ai\yutu\bin\yutu (node 스크립트)
    if (existsSync(join(d, 'yutu.cmd'))) {
      const js = join(d, 'node_modules', '@eat-pray-ai', 'yutu', 'bin', 'yutu');
      if (existsSync(js)) return [process.execPath, js];
    }
  }
  return null;
}

export const spawnYutu: YutuRunner = (args, { cwd, env }) =>
  new Promise((resolve, reject) => {
    const cmd = resolveYutu(env);
    if (!cmd) {
      reject(new ConfigError('yutu 실행 파일을 찾지 못했습니다. /video-setup으로 설치를 확인하세요.'));
      return;
    }
    const [bin, ...pre] = cmd;
    const p = spawn(bin, [...pre, ...args], { cwd, env, windowsHide: true });
    let stdout = '';
    let stderr = '';
    p.stdout.on('data', (d) => (stdout += d));
    p.stderr.on('data', (d) => (stderr += d));
    p.on('error', (e) => reject(new ConfigError(`yutu 실행 실패: ${e.message} (설치·PATH 확인, ${dirname(bin)})`)));
    p.on('close', (code) => resolve({ code: code ?? 1, stdout, stderr }));
  });
