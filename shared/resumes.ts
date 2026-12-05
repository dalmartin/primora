// Resumes: shared by the extension's content scripts, background and dashboard. No dependencies.

export const RESUMES_TABLE = 'resumes';
export const RESUME_BUCKET = 'resumes';
export const MAX_RESUME_BYTES = 10 * 1024 * 1024;

export interface Resume {
  id: string;
  user_id: string;
  sha256: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  storage_path: string;
  created_at: string;
  label: string | null;
  parent_id: string | null;
}

const MIME_BY_EXT: Record<string, string> = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};
const EXT_BY_MIME = Object.fromEntries(Object.entries(MIME_BY_EXT).map(([e, m]) => [m, e]));

/** `accept` attribute for resume pickers. */
export const RESUME_ACCEPT = '.pdf,.doc,.docx,' + Object.values(MIME_BY_EXT).join(',');

/** The canonical MIME type if this is a resume format (PDF, DOC, DOCX), else null. */
export function resumeMime(fileName: string, type: string): string | null {
  if (EXT_BY_MIME[type]) return type;
  const ext = fileName.toLowerCase().match(/\.([a-z]+)$/)?.[1];
  return (ext && MIME_BY_EXT[ext]) || null;
}

/** Storage path: <user_id>/<sha256>.<ext>. Same bytes, same path. */
export function resumePath(userId: string, sha256: string, mime: string): string {
  return `${userId}/${sha256}.${EXT_BY_MIME[mime] ?? 'bin'}`;
}

const RESUME_WORDS = /r[eé]sum[eé]|\bcv\b|curriculum vitae/i;
const OTHER_WORDS = /cover\s*letter|transcript|portfolio|writing sample|work sample|references|letter of rec/i;

/**
 * Was this file picked for the resume slot? `contexts` are the texts around the file
 * input, nearest first (its own id/name/label, then each wrapper). The nearest text that
 * mentions either kind decides; if one text mentions both, whichever comes first wins.
 * With no clue at all, the file name decides, and an unnamed file counts as a resume.
 */
export function isResumeUpload(contexts: string[], fileName: string): boolean {
  for (const text of contexts) {
    const r = text.search(RESUME_WORDS);
    const o = text.search(OTHER_WORDS);
    if (r < 0 && o < 0) continue;
    if (o < 0) return true;
    if (r < 0) return false;
    return r < o;
  }
  return !OTHER_WORDS.test(fileName.replace(/[_-]+/g, ' '));
}

export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromBase64(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function formatSize(bytes: number): string {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
