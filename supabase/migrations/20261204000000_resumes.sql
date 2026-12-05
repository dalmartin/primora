-- 2026-12-04: resumes used in applications. One row per distinct file per user (by SHA-256
-- of the bytes); applications point at the one they used. Files live in the private
-- "resumes" bucket at <user_id>/<sha256>.<ext>.

create table public.resumes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  file_name text not null,
  mime_type text not null,
  size_bytes integer not null check (size_bytes > 0),
  storage_path text not null,
  created_at timestamptz not null default now(),
  -- Room for version history later: a name ("SWE resume") and the version this one replaced.
  label text,
  parent_id uuid references public.resumes (id) on delete set null,
  unique (user_id, sha256)
);

alter table public.resumes enable row level security;

create policy "own resumes" on public.resumes
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

alter table public.job_applications
  add column resume_id uuid references public.resumes (id) on delete set null;

create index job_applications_resume_idx on public.job_applications (resume_id);

-- Private bucket, 10 MB per file, resume formats only.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'resumes', 'resumes', false, 10485760,
  array[
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ]
)
on conflict (id) do nothing;

-- Each user reads, adds and deletes files only in their own folder.
create policy "own resume files: read" on storage.objects
  for select to authenticated
  using (bucket_id = 'resumes' and (storage.foldername(name))[1] = auth.uid()::text);

create policy "own resume files: add" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'resumes' and (storage.foldername(name))[1] = auth.uid()::text);

create policy "own resume files: delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'resumes' and (storage.foldername(name))[1] = auth.uid()::text);
