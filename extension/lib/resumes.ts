import { supabase } from './supabase';
import {
  RESUMES_TABLE,
  RESUME_BUCKET,
  resumePath,
  sha256Hex,
  type Resume,
} from '../../shared/resumes';
import { TABLE } from '../../shared/applications';

export interface ResumeFile {
  bytes: Uint8Array;
  name: string;
  mime: string;
}

/**
 * Store a resume once per user: the same bytes (same SHA-256) reuse the existing row and
 * file. Used by the background (captured on submit, toast upload) and the dashboard.
 */
export async function saveResume(userId: string, file: ResumeFile, sha?: string): Promise<Resume> {
  const sha256 = sha ?? (await sha256Hex(file.bytes));
  const find = () => supabase.from(RESUMES_TABLE).select('*').eq('sha256', sha256).maybeSingle();

  const existing = await find();
  if (existing.error) throw existing.error;
  if (existing.data) return existing.data as Resume;

  const path = resumePath(userId, sha256, file.mime);
  const up = await supabase.storage
    .from(RESUME_BUCKET)
    .upload(path, new Blob([file.bytes as BlobPart], { type: file.mime }), { contentType: file.mime, upsert: false });
  // Already there (an earlier attempt uploaded it but didn't get to the row): fine, same bytes.
  if (up.error && !/exist|duplicate/i.test(up.error.message)) throw up.error;

  const ins = await supabase
    .from(RESUMES_TABLE)
    .upsert(
      { user_id: userId, sha256, file_name: file.name, mime_type: file.mime, size_bytes: file.bytes.length, storage_path: path },
      { onConflict: 'user_id,sha256', ignoreDuplicates: true },
    )
    .select('*');
  if (ins.error) throw ins.error;
  if (ins.data?.length) return ins.data[0] as Resume;
  // Lost a race with another save of the same file.
  const again = await find();
  if (again.error || !again.data) throw again.error ?? new Error('Resume row missing after save');
  return again.data as Resume;
}

/** Point an application (by posting key) at a resume. `onlyIfEmpty` keeps an existing link. */
export async function linkResume(postingKey: string, resumeId: string, onlyIfEmpty = false): Promise<boolean> {
  let q = supabase.from(TABLE).update({ resume_id: resumeId }).eq('posting_key', postingKey);
  if (onlyIfEmpty) q = q.is('resume_id', null);
  const { data, error } = await q.select('id');
  if (error) throw error;
  return (data ?? []).length > 0;
}

/** A short-lived link to open a stored resume. */
export async function resumeUrl(r: Pick<Resume, 'storage_path' | 'file_name'>): Promise<string> {
  const { data, error } = await supabase.storage.from(RESUME_BUCKET).createSignedUrl(r.storage_path, 120);
  if (error || !data) throw error ?? new Error('No link');
  return data.signedUrl;
}
