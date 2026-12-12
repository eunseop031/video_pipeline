import type { DurationSec, JobSpec, Scene } from '../../src/job.js';

const ROLES = ['intro', 'principle', 'analogy', 'conclusion'] as const;

export function scenesOf(n: number): Scene[] {
  return Array.from({ length: n }, (_, i) => ({
    role: n === 1 ? 'hook' : ROLES[Math.min(i, ROLES.length - 1)],
    description: `장면 ${i + 1} 설명`,
    narration: `토네이도는 따뜻한 공기와 차가운 공기가 만나 생깁니다. 장면 ${i + 1}입니다.`,
    prompt: `Wide shot of a tornado over plains, scene ${i + 1}`,
  }));
}

export function validSpec(overrides: Partial<JobSpec> = {}): JobSpec {
  const durationSec: DurationSec = overrides.durationSec ?? 60;
  return {
    topic: '토네이도는 왜 회오리 모양으로 돌까',
    topicSource: 'manual',
    slug: 'tornado-spin',
    durationSec,
    hook: '토네이도는 왜 회오리 모양으로 돌까?',
    conclusion: '바람의 방향과 속도 차이가 공기를 회전시키기 때문입니다.',
    stylePrompt: 'Cinematic documentary style, natural lighting, vertical 9:16 framing.',
    scenes: scenesOf(durationSec / 15),
    title: '토네이도는 왜 회오리 모양으로 돌까?',
    description: '토네이도가 회전하는 이유를 짧게 정리했습니다.',
    hashtags: ['#shorts', '#과학', '#토네이도'],
    sources: [{ url: 'https://www.weather.gov/safety/tornado', title: 'NWS Tornado', claim: '윈드시어' }],
    ...overrides,
  };
}
