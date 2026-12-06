// Resume results: how far the applications sent with each resume got. No dependencies
// beyond shared/applications.ts.
import { effectiveStatus, type Application, type Stage } from './applications.ts';

/**
 * Where one application stands, for scoring the resume it used.
 * - oa / interview / offer: a hit (furthest stage reached, so a later rejection keeps the credit)
 * - rejected / no_response: heard back without a hit, or went quiet (the 30-day ghost rule)
 * - waiting: still "applied" inside the ghost window; not counted either way yet
 */
export type Outcome = Exclude<Stage, 'applied'> | 'rejected' | 'no_response' | 'waiting';

/** Bar order: best first, then misses, then the undecided. */
export const OUTCOMES: Outcome[] = ['offer', 'interview', 'oa', 'rejected', 'no_response', 'waiting'];

export const OUTCOME_LABEL: Record<Outcome, string> = {
  offer: 'Offer',
  interview: 'Interview',
  oa: 'OA',
  rejected: 'Rejected',
  no_response: 'No response',
  waiting: 'Waiting',
};

export const HIT_OUTCOMES: Outcome[] = ['offer', 'interview', 'oa'];

/** Below this many settled applications, a hit rate is flagged as a low sample. */
export const LOW_SAMPLE = 10;

type Scored = Pick<Application, 'status' | 'status_updated_at' | 'furthest_stage'>;

export function outcome(a: Scored, now = Date.now()): Outcome {
  if (a.furthest_stage && a.furthest_stage !== 'applied') return a.furthest_stage;
  const s = effectiveStatus(a, now);
  if (s === 'rejected') return 'rejected';
  if (s === 'ghosted') return 'no_response';
  return 'waiting';
}

export interface ResumeStats {
  total: number;
  counts: Record<Outcome, number>;
  hits: number;
  /** Applications with a result: hits plus misses (everything but waiting). */
  settled: number;
  /** hits / settled, or null with nothing settled. */
  rate: number | null;
  lowSample: boolean;
}

export function emptyStats(): ResumeStats {
  return {
    total: 0,
    counts: Object.fromEntries(OUTCOMES.map((o) => [o, 0])) as Record<Outcome, number>,
    hits: 0,
    settled: 0,
    rate: null,
    lowSample: true,
  };
}

/** Stats per resume id, for every application that has a resume. */
export function statsByResume(
  apps: (Scored & Pick<Application, 'resume_id'>)[],
  now = Date.now(),
): Map<string, ResumeStats> {
  const out = new Map<string, ResumeStats>();
  for (const a of apps) {
    if (!a.resume_id) continue;
    let s = out.get(a.resume_id);
    if (!s) out.set(a.resume_id, (s = emptyStats()));
    s.total++;
    s.counts[outcome(a, now)]++;
  }
  for (const s of out.values()) {
    s.hits = HIT_OUTCOMES.reduce((n, o) => n + s.counts[o], 0);
    s.settled = s.total - s.counts.waiting;
    s.rate = s.settled ? s.hits / s.settled : null;
    s.lowSample = s.settled < LOW_SAMPLE;
  }
  return out;
}
