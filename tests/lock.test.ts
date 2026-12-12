import { expect, test } from 'vitest';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { withJobLock } from '../src/lock.js';
import { JobLockedError } from '../src/errors.js';

test('[C1] 살아 있는 프로세스가 잡은 잠금이 있으면 JobLockedError', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vp-lock-'));
  writeFileSync(join(dir, '.lock'), JSON.stringify({ pid: process.pid }));
  let ran = false;
  await expect(withJobLock(dir, async () => { ran = true; })).rejects.toBeInstanceOf(JobLockedError);
  expect(ran).toBe(false);
});

test('[C1] 죽은 프로세스의 잠금은 넘겨받고, 끝나면 잠금을 지운다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vp-lock-'));
  writeFileSync(join(dir, '.lock'), JSON.stringify({ pid: 999999 }));
  expect(await withJobLock(dir, async () => existsSync(join(dir, '.lock')))).toBe(true);
  expect(existsSync(join(dir, '.lock'))).toBe(false);
});

test('[C1] 작업이 throw해도 잠금을 지운다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vp-lock-'));
  await expect(withJobLock(dir, async () => { throw new Error('x'); })).rejects.toThrow('x');
  expect(existsSync(join(dir, '.lock'))).toBe(false);
});
