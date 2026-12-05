import type { ResumePayload } from './messages';
import { MAX_RESUME_BYTES, fromBase64, resumeMime, sha256Hex } from '../../shared/resumes';

/** A resume held by the background: its identity, with the bytes stored separately by hash. */
export interface ResumeRef {
  sha256: string;
  name: string;
  mime: string;
}

interface Stashed extends ResumeRef {
  at: number;
  postingKey: string | null;
}

const STASH_KEY = 'primora:resume-stash';
const BLOB_PREFIX = 'primora:resume-blob:';
/** A resume picked this long ago no longer belongs to the submit that just happened. */
const STASH_MAX_AGE_MS = 3 * 60 * 60 * 1000;

/** Check a payload from a page and keep its bytes; returns its ref, or null if it isn't a resume. */
export async function keepPayload(file: ResumePayload): Promise<ResumeRef | null> {
  const mime = resumeMime(file.name, file.type);
  if (!mime) return null;
  const bytes = fromBase64(file.data);
  if (bytes.length === 0 || bytes.length > MAX_RESUME_BYTES) return null;
  const sha256 = await sha256Hex(bytes);
  await browser.storage.local.set({ [BLOB_PREFIX + sha256]: file.data });
  return { sha256, name: file.name, mime };
}

export async function readBlob(sha256: string): Promise<Uint8Array | null> {
  const got = await browser.storage.local.get(BLOB_PREFIX + sha256);
  const b64 = got[BLOB_PREFIX + sha256] as string | undefined;
  return b64 ? fromBase64(b64) : null;
}

async function readStash(): Promise<Record<string, Stashed>> {
  const got = await browser.storage.local.get(STASH_KEY);
  return (got[STASH_KEY] as Record<string, Stashed> | undefined) ?? {};
}

/** The latest resume picked in this tab replaces any earlier one. */
export async function stashForTab(tabId: number, ref: ResumeRef, postingKey: string | null) {
  const stash = await readStash();
  for (const [k, v] of Object.entries(stash)) if (Date.now() - v.at > STASH_MAX_AGE_MS) delete stash[k];
  stash[tabId] = { ...ref, at: Date.now(), postingKey };
  await browser.storage.local.set({ [STASH_KEY]: stash });
}

/**
 * The resume picked in this tab for this posting, removed from the stash. A resume picked
 * on a different posting (known key that doesn't match) stays out of it.
 */
export async function takeForTab(tabId: number | undefined, postingKey: string): Promise<ResumeRef | null> {
  if (tabId === undefined) return null;
  const stash = await readStash();
  const s = stash[tabId];
  if (!s) return null;
  delete stash[tabId];
  await browser.storage.local.set({ [STASH_KEY]: stash });
  if (Date.now() - s.at > STASH_MAX_AGE_MS) return null;
  if (s.postingKey && s.postingKey !== postingKey) return null;
  return { sha256: s.sha256, name: s.name, mime: s.mime };
}

/** Drop stored bytes nothing points at any more. */
export async function pruneBlobs(keep: Iterable<string>) {
  const wanted = new Set([...keep, ...Object.values(await readStash()).map((s) => s.sha256)]);
  const all = await browser.storage.local.get(null);
  const stale = Object.keys(all).filter((k) => k.startsWith(BLOB_PREFIX) && !wanted.has(k.slice(BLOB_PREFIX.length)));
  if (stale.length) await browser.storage.local.remove(stale);
}
