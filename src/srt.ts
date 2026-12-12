export interface SubtitleScene {
  text: string;
  startSec: number;
  durationSec: number;
}

/** 9:16 화면 폭에 맞춘 한 줄 최대 글자 수 */
export const MAX_LINE_CHARS = 16;

const len = (s: string) => [...s].length;

function packWords(sentence: string, maxChars: number): string[] {
  const out: string[] = [];
  let line = '';
  for (let word of sentence.split(' ')) {
    while (len(word) > maxChars) {
      if (line) { out.push(line); line = ''; }
      const chars = [...word];
      out.push(chars.slice(0, maxChars).join(''));
      word = chars.slice(maxChars).join('');
    }
    if (!word) continue;
    const next = line ? `${line} ${word}` : word;
    if (len(next) <= maxChars) line = next;
    else { out.push(line); line = word; }
  }
  if (line) out.push(line);
  return out;
}

/** 문장 끝(. ! ? 。)에서 먼저 나누고, 긴 문장은 어절 단위로 maxChars 이하가 되게 채운다 */
export function splitCues(text: string, maxChars = MAX_LINE_CHARS): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const sentences = clean.split(/(?<=[.!?。？！])\s+/);
  return sentences.flatMap((s) => packWords(s, maxChars));
}

function timecode(sec: number): string {
  const ms = Math.round(sec * 1000);
  const z = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${z(Math.floor(ms / 3_600_000))}:${z(Math.floor(ms / 60_000) % 60)}:${z(Math.floor(ms / 1000) % 60)},${z(ms % 1000, 3)}`;
}

/** 장면 안에서 큐 시간은 글자 수(공백 제외)에 비례해 나눈다 */
export function buildSrt(scenes: SubtitleScene[]): string {
  const blocks: string[] = [];
  for (const scene of scenes) {
    const cues = splitCues(scene.text);
    const weights = cues.map((c) => Math.max(1, len(c.replace(/ /g, ''))));
    const total = weights.reduce((a, b) => a + b, 0);
    let acc = 0;
    cues.forEach((cue, i) => {
      const a = scene.startSec + (scene.durationSec * acc) / total;
      acc += weights[i];
      const z = scene.startSec + (scene.durationSec * acc) / total;
      blocks.push(`${blocks.length + 1}\n${timecode(a)} --> ${timecode(z)}\n${cue}\n`);
    });
  }
  return blocks.join('\n');
}
