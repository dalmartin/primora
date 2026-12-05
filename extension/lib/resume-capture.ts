import type { StashResumeMessage } from './messages';
import { parsePostingUrl } from '../../shared/applications';
import { MAX_RESUME_BYTES, isResumeUpload, resumeMime } from '../../shared/resumes';

/**
 * Notice the resume picked (or dropped) on an application form and hand it to the
 * background, which keeps it for this tab until the submit is detected. Handing it off
 * right away matters: Greenhouse redirects to a new page on submit, losing the File.
 * Files for cover letters, transcripts and the like are skipped.
 */
export function watchResumeUploads() {
  const handle = async (files: FileList | null | undefined, target: Element | null) => {
    const file = [...(files ?? [])].find((f) => resumeMime(f.name, f.type));
    if (!file || file.size === 0 || file.size > MAX_RESUME_BYTES) return;
    if (!isResumeUpload(contextsFor(target), file.name)) return;
    const msg: StashResumeMessage = {
      type: 'stash-resume',
      file: { name: file.name, type: resumeMime(file.name, file.type)!, data: await fileToBase64(file) },
      postingKey: parsePostingUrl(location.href)?.key ?? null,
    };
    try {
      await browser.runtime.sendMessage(msg);
    } catch (e) {
      console.error('Primora: could not keep the resume', e);
    }
  };

  document.addEventListener(
    'change',
    (e) => {
      const t = e.target as HTMLInputElement | null;
      if (t?.tagName === 'INPUT' && t.type === 'file') void handle(t.files, t);
    },
    true,
  );
  // Drop zones (Ashby and others) often never fill a file input.
  document.addEventListener('drop', (e) => void handle(e.dataTransfer?.files, e.target as Element | null), true);
}

/** Text around the upload control, nearest first: its own attributes and labels, then wrappers. */
function contextsFor(el: Element | null): string[] {
  if (!el) return [];
  const own = [
    el.id,
    el.getAttribute('name'),
    el.getAttribute('aria-label'),
    el.getAttribute('data-automation-id'),
    ...[...((el as HTMLInputElement).labels ?? [])].map((l) => l.textContent),
  ];
  const out = [own.filter(Boolean).join(' ').replace(/[_-]+/g, ' ')];
  let node = el.parentElement;
  for (let i = 0; node && i < 6; i++, node = node.parentElement) {
    const t = (node.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (t.length > 600) break; // that's the whole form; too broad to say which slot this is
    out.push(t);
  }
  return out;
}

/**
 * A page's File as base64. Not via file.arrayBuffer(): in Firefox content scripts that
 * buffer belongs to the page, and typed-array methods on it throw "Permission denied to
 * access property 'constructor'". FileReader hands back a plain string.
 */
export function fileToBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''));
    reader.onerror = () => reject(reader.error ?? new Error('Could not read the file'));
    reader.readAsDataURL(file);
  });
}
