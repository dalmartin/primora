-- 2026-12-03: the extension now also logs Workday, Eightfold, and Indeed Apply
-- (Indeed's own "Apply now" and Glassdoor "Easy Apply").
alter table public.job_applications drop constraint job_applications_source_check;
alter table public.job_applications add constraint job_applications_source_check
  check (source in ('greenhouse', 'ashby', 'workday', 'eightfold', 'indeed', 'glassdoor', 'manual'));
