import type { PageContext } from './detector';

/**
 * Glassdoor and Indeed job pages hand off to Indeed Apply (smartapply.indeed.com), a
 * different site, often in a new tab, whose URL doesn't name the job. The job page
 * records what was clicked; the apply flow reads it back when the submit lands.
 */
const HANDOFF_KEY = 'primora:apply-handoff';
const HANDOFF_MAX_AGE_MS = 60 * 60 * 1000;

export async function recordHandoff(ctx: PageContext) {
  await browser.storage.local.set({ [HANDOFF_KEY]: { ...ctx, at: Date.now() } });
}

export async function takeHandoff(): Promise<PageContext | null> {
  const got = await browser.storage.local.get(HANDOFF_KEY);
  const h = got[HANDOFF_KEY] as (PageContext & { at: number }) | undefined;
  await browser.storage.local.remove(HANDOFF_KEY);
  return h && Date.now() - h.at < HANDOFF_MAX_AGE_MS ? h : null;
}

/** Listen for clicks on apply buttons and record the job they belong to. */
export function watchApplyClicks(isApply: (label: string, el: Element) => boolean, read: () => PageContext | null) {
  document.addEventListener(
    'click',
    (e) => {
      const btn = (e.target as Element | null)?.closest?.('button, a, [role="button"]');
      if (!btn) return;
      const label = (btn.textContent || btn.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
      if (!isApply(label, btn)) return;
      const ctx = read();
      if (ctx) void recordHandoff(ctx);
    },
    true,
  );
}

export function cleanName(s: string | null | undefined): string | null {
  // Glassdoor appends the star rating to employer names: "Acme 4.2 ★".
  const t = s?.replace(/\s*\d(\.\d)?\s*★?\s*$/, '').replace(/\s+/g, ' ').trim();
  return t || null;
}
