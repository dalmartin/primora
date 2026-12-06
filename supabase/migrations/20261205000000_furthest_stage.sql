-- Furthest stage an application reached, so a resume keeps credit for an OA or interview
-- even after the application ends in "rejected" or "ghosted" (the status only holds the latest).
--
-- Rules, applied by the trigger whatever client writes the row:
-- - On insert: the status if it's a stage (oa / interview / offer), else 'applied'.
-- - Status changes to oa / interview / offer / applied: the furthest stage becomes that status.
--   Moving back to an earlier stage means "that was a mistake", so it can go down.
-- - Status changes to rejected / ghosted: the furthest stage stays (that's the outcome).
-- - Clients can't set it directly; any other update keeps the old value.

alter table public.job_applications
  add column furthest_stage text not null default 'applied'
    check (furthest_stage in ('applied', 'oa', 'interview', 'offer'));

-- Backfill from the current status. An interview that later turned into a rejection can't be
-- recovered here; those rows count from 'applied'.
update public.job_applications
  set furthest_stage = status
  where status in ('oa', 'interview', 'offer');

create function public.set_furthest_stage() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.furthest_stage := case when new.status in ('oa', 'interview', 'offer') then new.status else 'applied' end;
  elsif new.status is distinct from old.status and new.status in ('applied', 'oa', 'interview', 'offer') then
    new.furthest_stage := new.status;
  else
    new.furthest_stage := old.furthest_stage;
  end if;
  return new;
end;
$$;

create trigger job_applications_furthest_stage
  before insert or update on public.job_applications
  for each row execute function public.set_furthest_stage();
