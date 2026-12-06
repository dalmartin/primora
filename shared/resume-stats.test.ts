// Run: node --test shared/*.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Application, Stage, Status } from './applications.ts';
import { outcome, statsByResume } from './resume-stats.ts';

const NOW = new Date('2026-12-05T12:00:00Z').getTime();
const daysAgo = (n: number) => new Date(NOW - n * 86400000).toISOString();
const app = (status: Status, furthest: Stage, updatedDaysAgo: number, resume: string | null = 'r1') =>
  ({ status, furthest_stage: furthest, status_updated_at: daysAgo(updatedDaysAgo), resume_id: resume }) as Pick<
    Application,
    'status' | 'furthest_stage' | 'status_updated_at' | 'resume_id'
  >;

test('outcome: furthest stage wins over a later rejection or ghosting', () => {
  assert.equal(outcome(app('rejected', 'interview', 1), NOW), 'interview');
  assert.equal(outcome(app('ghosted', 'oa', 1), NOW), 'oa');
  assert.equal(outcome(app('offer', 'offer', 1), NOW), 'offer');
});

test('outcome: misses and waiting use the 30-day ghost rule', () => {
  assert.equal(outcome(app('applied', 'applied', 5), NOW), 'waiting');
  assert.equal(outcome(app('applied', 'applied', 29), NOW), 'waiting');
  assert.equal(outcome(app('applied', 'applied', 30), NOW), 'no_response');
  assert.equal(outcome(app('ghosted', 'applied', 1), NOW), 'no_response');
  assert.equal(outcome(app('rejected', 'applied', 1), NOW), 'rejected');
});

test('a late hit after counting as no response raises the rate', () => {
  const apps = [app('applied', 'applied', 40), app('rejected', 'applied', 3)];
  assert.equal(statsByResume(apps, NOW).get('r1')!.rate, 0);
  apps[0] = app('oa', 'oa', 0); // heard back on day 41
  assert.equal(statsByResume(apps, NOW).get('r1')!.rate, 0.5);
});

test('stats per resume: hits over settled, waiting left out, low sample flag', () => {
  const apps = [
    app('offer', 'offer', 1),
    app('rejected', 'interview', 1),
    app('oa', 'oa', 1),
    app('rejected', 'applied', 1),
    app('applied', 'applied', 45),
    app('applied', 'applied', 3),
    app('applied', 'applied', 3, 'r2'),
    app('applied', 'applied', 3, null),
  ];
  const s = statsByResume(apps, NOW);
  const r1 = s.get('r1')!;
  assert.equal(r1.total, 6);
  assert.equal(r1.hits, 3);
  assert.equal(r1.settled, 5);
  assert.equal(r1.rate, 3 / 5);
  assert.equal(r1.counts.waiting, 1);
  assert.equal(r1.counts.no_response, 1);
  assert.equal(r1.lowSample, true);
  assert.deepEqual([s.get('r2')!.rate, s.get('r2')!.settled], [null, 0]);
  assert.equal(s.size, 2); // no-resume applications are skipped
});
