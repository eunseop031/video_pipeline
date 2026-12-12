import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { SpecError } from './errors.js';

export type DurationSec = 15 | 30 | 45 | 60;
export type SceneRole = 'hook' | 'intro' | 'principle' | 'analogy' | 'conclusion';

export interface Scene {
  role: SceneRole;
  description: string;
  narration: string;
  prompt: string;
}

export interface Source {
  url: string;
  title?: string;
  claim?: string;
}

export interface JobSpec {
  topic: string;
  topicSource: 'suggested' | 'manual';
  slug: string;
  durationSec: DurationSec;
  hook: string;
  conclusion: string;
  stylePrompt: string;
  scenes: Scene[];
  title: string;
  description: string;
  hashtags: string[];
  sources: Source[];
}

export const CLIP_SECONDS = 15;
export const DURATIONS: DurationSec[] = [15, 30, 45, 60];

export const ROLE_PLAN: Record<DurationSec, SceneRole[]> = {
  15: ['hook'],
  30: ['intro', 'principle'],
  45: ['intro', 'principle', 'conclusion'],
  60: ['intro', 'principle', 'analogy', 'conclusion'],
};

const ROLES: SceneRole[] = ['hook', 'intro', 'principle', 'analogy', 'conclusion'];

export const MAX_NARRATION_CHARS = 85;
export const MAX_TITLE_CHARS = 100;
export const MAX_DESCRIPTION_CHARS = 4500;

/** 모든 장면에 적용되는 금지 패턴 (§4.3) */
export const BANNED_NARRATION_PATTERNS: RegExp[] = [
  /여러분/,
  /구독/,
  /좋아요/,
  /댓글/,
  /알림\s*설정/,
  /어떠신가요|어떻게\s*생각/,
  /않나요\s*[?？]/,
  /[!！]{2,}/,
];

/** 마지막 장면에만 적용: 질문으로 끝내지 않는다 (결론은 되묻지 않음) */
export const QUESTION_ENDING = /[?？]\s*$/;

export const NO_TEXT_CLAUSE =
  'No text, letters, captions, subtitles, logos or watermarks anywhere in the frame.';
export const NO_VOICE_CLAUSE = 'No dialogue, no speech, no voices, no music with lyrics; ambient sound only.';

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;

function normalizeSlug(s: unknown): string {
  const slug = String(s ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
  return slug || 'video';
}

function normalizeHashtags(raw: unknown): string[] {
  const tags = (Array.isArray(raw) ? raw : [])
    .filter((t): t is string => typeof t === 'string')
    .map((t) => t.replace(/\s+/g, ''))
    .filter((t) => t.replace(/^#/, '').length > 0)
    .map((t) => (t.startsWith('#') ? t : `#${t}`));
  const seen = new Set<string>();
  const unique = tags.filter((t) => {
    const k = t.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const shorts = unique.find((t) => t.toLowerCase() === '#shorts') ?? '#shorts';
  return [shorts, ...unique.filter((t) => t.toLowerCase() !== '#shorts')];
}

export function validateSpec(raw: unknown): JobSpec {
  if (!isObj(raw)) throw new SpecError('job spec이 JSON 객체가 아닙니다.', ['job spec이 JSON 객체가 아닙니다.']);
  const p: string[] = [];
  const r = raw;

  for (const k of ['topic', 'hook', 'conclusion', 'stylePrompt', 'title', 'description'] as const) {
    if (!isStr(r[k])) p.push(`${k}가 비어 있습니다.`);
  }
  if (r.topicSource !== 'suggested' && r.topicSource !== 'manual') {
    p.push('topicSource는 "suggested" 또는 "manual"이어야 합니다.');
  }

  const durationSec = r.durationSec as DurationSec;
  const durationOk = DURATIONS.includes(durationSec);
  if (!durationOk) p.push(`durationSec는 ${DURATIONS.join('/')} 중 하나여야 합니다 (받은 값: ${String(r.durationSec)}).`);

  const scenes = Array.isArray(r.scenes) ? (r.scenes as unknown[]) : [];
  if (!Array.isArray(r.scenes)) p.push('scenes가 배열이 아닙니다.');
  if (durationOk && scenes.length !== durationSec / CLIP_SECONDS) {
    p.push(`${durationSec}초 영상은 장면 ${durationSec / CLIP_SECONDS}개여야 합니다 (받은 값: ${scenes.length}개).`);
  }
  scenes.forEach((s, i) => {
    const n = `${i + 1}번째 장면`;
    if (!isObj(s)) { p.push(`${n}이 객체가 아닙니다.`); return; }
    if (!ROLES.includes(s.role as SceneRole)) p.push(`${n}: role은 ${ROLES.join('/')} 중 하나여야 합니다.`);
    if (!isStr(s.description)) p.push(`${n}: description이 비어 있습니다.`);
    if (!isStr(s.prompt)) p.push(`${n}: prompt가 비어 있습니다.`);
    if (!isStr(s.narration)) { p.push(`${n}: narration이 비어 있습니다.`); return; }
    const text = s.narration.trim();
    if ([...text].length > MAX_NARRATION_CHARS) {
      p.push(`${n}: 나레이션이 ${[...text].length}자입니다 (최대 ${MAX_NARRATION_CHARS}자).`);
    }
    for (const re of BANNED_NARRATION_PATTERNS) {
      if (re.test(text)) p.push(`${n}: 금지된 나레이션 표현이 있습니다 (${re.source}): "${text}"`);
    }
    if (i === scenes.length - 1 && scenes.length > 1 && QUESTION_ENDING.test(text)) {
      p.push(`${n}: 마지막 장면은 질문으로 끝나면 안 됩니다 (결론은 답으로 끝냅니다).`);
    }
  });

  if (isStr(r.title) && [...r.title].length > MAX_TITLE_CHARS) p.push(`title이 ${MAX_TITLE_CHARS}자를 넘습니다.`);
  if (isStr(r.description)) {
    if (/https?:\/\/|www\./i.test(r.description)) p.push('description에 URL을 넣지 않습니다 (출처는 sources에만).');
    if ([...r.description].length > MAX_DESCRIPTION_CHARS) p.push(`description이 ${MAX_DESCRIPTION_CHARS}자를 넘습니다.`);
    if (/[<>]/.test(r.description) || (isStr(r.title) && /[<>]/.test(r.title))) {
      p.push('title/description에 < > 문자는 YouTube에서 허용되지 않습니다.');
    }
  }

  const sources = Array.isArray(r.sources) ? (r.sources as unknown[]) : [];
  if (sources.length === 0) p.push('sources가 비어 있습니다 (사실 검증 출처 필수).');
  sources.forEach((s, i) => {
    if (!isObj(s) || !isStr(s.url) || !/^https?:\/\/\S+$/i.test(s.url)) p.push(`${i + 1}번째 출처의 url이 올바르지 않습니다.`);
  });

  if (p.length > 0) throw new SpecError(`job spec 검증 실패:\n- ${p.join('\n- ')}`, p);

  return {
    topic: (r.topic as string).trim(),
    topicSource: r.topicSource as JobSpec['topicSource'],
    slug: normalizeSlug(r.slug),
    durationSec,
    hook: (r.hook as string).trim(),
    conclusion: (r.conclusion as string).trim(),
    stylePrompt: (r.stylePrompt as string).trim(),
    scenes: (scenes as Scene[]).map((s) => ({
      role: s.role, description: s.description.trim(), narration: s.narration.trim(), prompt: s.prompt.trim(),
    })),
    title: (r.title as string).trim(),
    description: (r.description as string).trim(),
    hashtags: normalizeHashtags(r.hashtags),
    sources: sources as Source[],
  };
}

export function buildClipPrompt(spec: JobSpec, index: number): string {
  return [spec.stylePrompt, spec.scenes[index].prompt, 'Vertical 9:16 composition.', NO_TEXT_CLAUSE, NO_VOICE_CLAUSE].join(' ');
}

function stamp(d: Date): string {
  const z = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}_${z(d.getHours())}${z(d.getMinutes())}`;
}

export function createJobDir(spec: JobSpec, outputRoot: string, now: Date): string {
  const base = `${stamp(now)}_${spec.slug}`;
  let dir = join(outputRoot, base);
  for (let n = 2; existsSync(dir); n++) dir = join(outputRoot, `${base}_${n}`);
  mkdirSync(join(dir, 'clips'), { recursive: true });
  return dir;
}
