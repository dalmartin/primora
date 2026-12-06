// Run: node --test shared/*.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  effectiveStatus,
  parseJobTitle,
  parsePostingUrl,
  sortByPriority,
  urlPostingKey,
  type Application,
  type Status,
} from './applications.ts';

const NOW = new Date('2026-10-15T12:00:00Z').getTime();
const daysAgo = (n: number) => new Date(NOW - n * 86400000).toISOString();
const app = (id: string, status: Status, applied: number, updated = applied): Application => ({
  id, user_id: 'u', company: id, role: null, url: null, posting_key: id, source: 'manual',
  status, applied_at: daysAgo(applied), status_updated_at: daysAgo(updated), notes: null, created_at: daysAgo(applied), resume_id: null, furthest_stage: "applied",
});

test('auto-ghost after 30 days at applied only', () => {
  assert.equal(effectiveStatus(app('a', 'applied', 31), NOW), 'ghosted');
  assert.equal(effectiveStatus(app('a', 'applied', 29), NOW), 'applied');
  assert.equal(effectiveStatus(app('a', 'applied', 40, 2), NOW), 'applied'); // "still alive" reset
  assert.equal(effectiveStatus(app('a', 'oa', 60), NOW), 'oa');
});

test('priority sort: offer, interview, OA, applied, ghosted, rejected; newest first', () => {
  const sorted = sortByPriority(
    [
      app('rej', 'rejected', 1),
      app('old-applied', 'applied', 20),
      app('ghost', 'applied', 45),
      app('new-applied', 'applied', 2),
      app('oa', 'oa', 10),
      app('offer', 'offer', 50),
      app('int', 'interview', 30),
    ],
    NOW,
  ).map((a) => a.id);
  assert.deepEqual(sorted, ['offer', 'int', 'oa', 'new-applied', 'old-applied', 'ghost', 'rej']);
});

test('Greenhouse URLs: hosted, confirmation, embed, embed confirmation', () => {
  const key = 'greenhouse:anthropic:4461450008';
  for (const u of [
    'https://job-boards.greenhouse.io/anthropic/jobs/4461450008',
    'https://job-boards.greenhouse.io/anthropic/jobs/4461450008/confirmation',
    'https://boards.greenhouse.io/anthropic/jobs/4461450008?gh_src=abc',
    'https://job-boards.greenhouse.io/embed/job_app?for=anthropic&token=4461450008',
    'https://job-boards.greenhouse.io/embed/job_app/confirmation?for=anthropic&token=4461450008',
  ]) assert.equal(parsePostingUrl(u)?.key, key, u);
  assert.equal(parsePostingUrl('https://job-boards.greenhouse.io/anthropic'), null);
});

test('Ashby URLs', () => {
  const id = '34413f8d-26bf-4bbc-8ade-eb309a0e2245';
  const ref = parsePostingUrl(`https://jobs.ashbyhq.com/ramp/${id}/application`);
  assert.equal(ref?.key, `ashby:ramp:${id}`);
  assert.equal(ref?.canonicalUrl, `https://jobs.ashbyhq.com/ramp/${id}`);
  assert.equal(parsePostingUrl('https://jobs.ashbyhq.com/ramp'), null);
});

test('job titles from real pages', () => {
  assert.deepEqual(parseJobTitle('Job Application for Account Executive, AI Native at Anthropic'), {
    role: 'Account Executive, AI Native', company: 'Anthropic',
  });
  assert.deepEqual(parseJobTitle(' Security Engineer, Cloud @ Ramp'), { role: 'Security Engineer, Cloud', company: 'Ramp' });
  assert.deepEqual(parseJobTitle('Stripe Careers | Abuse Investigator'), { role: 'Abuse Investigator', company: 'Stripe' });
  assert.deepEqual(parseJobTitle('Careers at PayPal'), { role: null, company: 'PayPal' });
});

test('URL keys drop tracking params but keep job ids', () => {
  assert.equal(
    urlPostingKey('https://www.stripe.com/jobs/search?gh_jid=8172510&utm_source=x'),
    urlPostingKey('https://stripe.com/jobs/search/?gh_jid=8172510'),
  );
  assert.notEqual(urlPostingKey('https://a.com/j?gh_jid=1'), urlPostingKey('https://a.com/j?gh_jid=2'));
});

test('Workday URLs: job page, apply flow, details, myworkdaysite', () => {
  const ref = parsePostingUrl(
    'https://nvidia.wd5.myworkdayjobs.com/en-US/NVIDIAExternalCareerSite/job/US-CA-Santa-Clara/Software-Engineering-Intern_JR1999999/apply/applyManually',
  );
  assert.equal(ref?.ats, 'workday');
  assert.equal(ref?.key, 'workday:nvidia:jr1999999');
  assert.equal(ref?.role, 'Software Engineering Intern');
  assert.equal(
    ref?.canonicalUrl,
    'https://nvidia.wd5.myworkdayjobs.com/en-US/NVIDIAExternalCareerSite/job/US-CA-Santa-Clara/Software-Engineering-Intern_JR1999999',
  );
  // Same posting without the locale or the apply suffix.
  assert.equal(
    parsePostingUrl('https://nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite/job/US-CA-Santa-Clara/Software-Engineering-Intern_JR1999999')?.key,
    ref?.key,
  );
  assert.equal(parsePostingUrl('https://acme.wd1.myworkdayjobs.com/External/details/Data-Analyst-Intern_R-12345')?.key, 'workday:acme:r-12345');
  const site = parsePostingUrl('https://wd3.myworkdaysite.com/en-US/recruiting/acme/Careers/job/Remote/Intern--Finance_2024-001');
  assert.equal(site?.key, 'workday:acme:2024-001');
  assert.equal(site?.role, 'Intern Finance');
  // Search pages and sign-in pages have no posting.
  assert.equal(parsePostingUrl('https://nvidia.wd5.myworkdayjobs.com/en-US/NVIDIAExternalCareerSite'), null);
  assert.equal(parsePostingUrl('https://nvidia.wd5.myworkdayjobs.com/en-US/NVIDIAExternalCareerSite/userHome'), null);
});

test('Eightfold URLs', () => {
  const key = 'eightfold:paypal:274904646432';
  assert.equal(parsePostingUrl('https://paypal.eightfold.ai/careers?pid=274904646432&domain=paypal.com')?.key, key);
  assert.equal(parsePostingUrl('https://paypal.eightfold.ai/careers/job/274904646432')?.key, key);
  assert.equal(parsePostingUrl('https://paypal.eightfold.ai/careers/apply?pid=274904646432')?.canonicalUrl, 'https://paypal.eightfold.ai/careers?pid=274904646432');
  assert.equal(parsePostingUrl('https://paypal.eightfold.ai/careers?domain=paypal.com'), null);
  assert.equal(parsePostingUrl('https://app.eightfold.ai/careers?pid=1'), null);
});
