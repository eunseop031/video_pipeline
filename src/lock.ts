import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { JobLockedError } from './errors.js';

const LOCK = '.lock';

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function tryCreate(file: string): boolean {
  try {
    writeFileSync(file, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }), { flag: 'wx' });
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw e;
  }
}

/** 같은 작업 폴더에서 두 실행이 동시에 돌며 클립을 중복 생성·과금하지 않게 막는다 */
export async function withJobLock<T>(jobDir: string, fn: () => Promise<T>): Promise<T> {
  const file = join(jobDir, LOCK);
  if (!tryCreate(file)) {
    let pid = 0;
    try {
      pid = Number(JSON.parse(readFileSync(file, 'utf8')).pid) || 0;
    } catch {
      pid = 0;
    }
    if (pid && alive(pid)) {
      throw new JobLockedError(`이 작업 폴더는 다른 실행(pid ${pid})이 처리 중입니다. 끝날 때까지 기다리세요.`, { pid });
    }
    rmSync(file, { force: true });
    if (!tryCreate(file)) throw new JobLockedError('작업 폴더 잠금을 얻지 못했습니다. 잠시 후 다시 실행하세요.');
  }
  try {
    return await fn();
  } finally {
    rmSync(file, { force: true });
  }
}
