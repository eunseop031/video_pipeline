import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { configDir, loadConfig } from './config.js';

export interface DoctorReport {
  ok: boolean;
  node: string;
  nodeOk: boolean;
  ffmpeg: string | null;
  ffprobe: string | null;
  yutu: string | null;
  config: { dir: string; exists: boolean; hasApiKey: boolean };
  youtube: { dir: string; clientSecret: boolean; token: boolean };
}

/** yutu 기본 자격증명 폴더 (~/.config/yutu). 테스트용으로 VIDEO_PIPELINE_YUTU_DIR로 바꿀 수 있다 */
export function yutuDir(): string {
  return process.env.VIDEO_PIPELINE_YUTU_DIR || join(homedir(), '.config', 'yutu');
}

/** 명령을 실행해 첫 줄을 돌려준다. 실행 파일이 없으면 null */
export function probeTool(cmd: string): Promise<string | null> {
  const args = cmd === 'yutu' ? ['version'] : ['-version'];
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { windowsHide: true });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.on('error', () => resolve(null));
    p.on('close', () => resolve(out.trim().split(/\r?\n/)[0] || `${cmd} (버전 미확인)`));
  });
}

export async function doctor(probe: (cmd: string) => Promise<string | null> = probeTool): Promise<DoctorReport> {
  const dir = configDir();
  const major = Number(process.versions.node.split('.')[0]);
  const [ffmpeg, ffprobe, yutu] = await Promise.all([probe('ffmpeg'), probe('ffprobe'), probe('yutu')]);
  const exists = existsSync(join(dir, 'config.json'));
  let hasApiKey = false;
  try {
    hasApiKey = !!loadConfig(dir, { requireKey: false }).geminiApiKey;
  } catch {
    hasApiKey = false;
  }
  const nodeOk = major >= 20;
  const ydir = yutuDir();
  const youtube = {
    dir: ydir,
    clientSecret: existsSync(join(ydir, 'client_secret.json')),
    token: existsSync(join(ydir, 'youtube.token.json')),
  };
  return {
    ok: nodeOk && !!ffmpeg && !!ffprobe && !!yutu && hasApiKey && youtube.clientSecret && youtube.token,
    node: process.versions.node,
    nodeOk,
    ffmpeg,
    ffprobe,
    yutu,
    config: { dir, exists, hasApiKey },
    youtube,
  };
}
