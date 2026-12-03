import type { LogApplicationMessage, LogResult } from './messages';
import {
  companyFromHost,
  parseJobTitle,
  parsePostingUrl,
  urlPostingKey,
  type AutoSource,
  type PostingRef,
} from '../../shared/applications';

/** Names and identity a site script can supply when the URL alone doesn't have them. */
export interface PageContext {
  company?: string | null;
  role?: string | null;
  url?: string | null;
  key?: string | null;
  source?: AutoSource;
}

/**
 * Per-site rules for spotting a finished application. Checked against real pages
 * (2026-10-15):
 * - Greenhouse redirects to `/<board>/jobs/<id>/confirmation` (hosted) or
 *   `/embed/job_app/confirmation?for=&token=` (iframe on a company site).
 * - Ashby stays on `/application` and renders "Your application was successfully
 *   submitted..." (orgs can customize the text, so the form disappearing counts too).
 * Workday, Eightfold and Indeed Apply (2026-12-03): see their content scripts.
 */
export interface SiteRules {
  ats: AutoSource;
  /** Strong signal: this URL only appears after a successful submit. */
  isConfirmationUrl?: (url: URL) => boolean;
  /** Strong signal: text only shown after a successful submit, even without seeing the click. */
  strongSuccessText?: RegExp;
  /** Weaker signal: counts only shortly after we saw the user hit submit. */
  successTextAfterSubmit: RegExp;
  /** Which clicks count as "submit". Default: a submit-type button or a label containing "submit". */
  isSubmitControl?: (el: Element, label: string) => boolean;
  /** Arm on any form `submit` event (default true). Off for sites whose sign-in forms would arm it. */
  armOnFormSubmit?: boolean;
  /**
   * After a seen submit click, the application form vanishing (URL unchanged, gone for a few
   * seconds) counts as success. For sites that swap the form for a custom thank-you message.
   */
  formGoneMeansSuccess?: boolean;
  /** Read the role off the page at submit time, before the form is replaced. */
  scrapeRole?: () => string | null;
  /** Extra names / identity, e.g. from a job page that handed off to this one. */
  context?: () => Promise<PageContext | null>;
}

interface Armed {
  ref: PostingRef | null;
  title: string;
  href: string;
  at: number;
  role?: string | null;
  /** Visible form fields when armed; only set on the in-memory copy. */
  fields?: number;
}

const ARMED_KEY = 'primora:armed';
const ARMED_WINDOW_MS = 10 * 60 * 1000;
/** How long after the submit click a vanished form still counts. */
const FORM_GONE_WINDOW_MS = 2 * 60 * 1000;
/** The form has to stay gone this long (rules out a spinner swapped in mid-submit). */
const FORM_GONE_HOLD_MS = 3000;

const DEFAULT_SUBMIT = (el: Element, label: string) =>
  (el as HTMLButtonElement).type === 'submit' || /submit/i.test(label);

export function runDetector(rules: SiteRules) {
  const reported = new Set<string>();
  let memoryArmed: Armed | null = null;
  let goneSince: number | null = null;

  const readArmed = (): Armed | null => {
    if (memoryArmed && Date.now() - memoryArmed.at < ARMED_WINDOW_MS) return memoryArmed;
    try {
      const a = JSON.parse(sessionStorage.getItem(ARMED_KEY) ?? 'null') as Armed | null;
      return a && Date.now() - a.at < ARMED_WINDOW_MS ? a : null;
    } catch {
      return null;
    }
  };

  const arm = () => {
    // Keep the posting from an earlier arm if this page's URL has lost it (multi-step SPAs).
    const prev = readArmed();
    const fromUrl = parsePostingUrl(location.href);
    const armed: Armed = {
      ref: fromUrl ?? prev?.ref ?? null,
      title: !fromUrl && prev ? prev.title : document.title,
      href: location.href,
      at: Date.now(),
      role: safe(rules.scrapeRole) ?? prev?.role ?? null,
    };
    try {
      // sessionStorage survives the same-origin redirect to the confirmation page.
      sessionStorage.setItem(ARMED_KEY, JSON.stringify(armed));
    } catch {
      // Storage blocked (some iframes): the in-memory copy still works.
    }
    memoryArmed = { ...armed, fields: visibleFieldCount() };
    goneSince = null;
    schedule();
  };

  // Capture phase so we see it before the page's own handlers.
  if (rules.armOnFormSubmit !== false) document.addEventListener('submit', arm, true);
  const isSubmit = rules.isSubmitControl ?? DEFAULT_SUBMIT;
  document.addEventListener(
    'click',
    (e) => {
      const btn = (e.target as Element | null)?.closest?.('button, input[type="submit"], [role="button"]');
      if (!btn) return;
      const label = (btn.textContent || (btn as HTMLInputElement).value || btn.getAttribute('aria-label') || '').trim();
      if (isSubmit(btn, label)) arm();
    },
    true,
  );

  const formGone = (armed: Armed | null): boolean => {
    if (!rules.formGoneMeansSuccess || !armed || armed !== memoryArmed) return false;
    if ((armed.fields ?? 0) < 2 || location.href !== armed.href || Date.now() - armed.at > FORM_GONE_WINDOW_MS) {
      goneSince = null;
      return false;
    }
    if (visibleFieldCount() > 0 || !(document.body?.innerText ?? '').trim()) {
      goneSince = null;
      return false;
    }
    // The once-a-second re-check while armed comes back here until the hold time passes.
    goneSince ??= Date.now();
    return Date.now() - goneSince >= FORM_GONE_HOLD_MS;
  };

  const check = () => {
    const url = new URL(location.href);
    const armed = readArmed();
    const ref = parsePostingUrl(url.href) ?? armed?.ref ?? null;

    let success = false;
    if (rules.isConfirmationUrl?.(url)) success = true;
    else if (rules.strongSuccessText || armed) {
      const text = pageText();
      if (rules.strongSuccessText?.test(text)) success = true;
      else if (armed && rules.successTextAfterSubmit.test(text)) success = true;
      else if (formGone(armed)) success = true;
    }
    if (!success) return;

    const key = ref?.key ?? url.href;
    if (reported.has(key)) return;
    reported.add(key);
    try {
      sessionStorage.removeItem(ARMED_KEY);
    } catch {
      // ignore
    }
    memoryArmed = null;
    goneSince = null;
    void report(ref, armed);
  };

  let pending: number | undefined;
  const schedule = () => {
    clearTimeout(pending);
    pending = window.setTimeout(check, 300);
  };
  new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  // SPA navigations don't fire events content scripts can hear; poll the URL. While armed,
  // also re-check every second: changes inside shadow DOM don't reach the observer.
  let lastHref = location.href;
  setInterval(() => {
    if (location.href !== lastHref) {
      lastHref = location.href;
      schedule();
    } else if (readArmed()) {
      check();
    }
  }, 1000);
  schedule();

  async function report(ref: PostingRef | null, armed: Armed | null) {
    const ctx = await safeAsync(rules.context);
    // Confirmation pages are titled "Thank you for applying"; never mistake that for a role.
    const title = armed?.title || (/thank you|confirmation|submitted/i.test(document.title) ? '' : document.title);
    const parsed = parseJobTitle(title);
    const pageUrl = ctx?.url ?? armed?.href ?? location.href;
    const company =
      ctx?.company ||
      parsed.company ||
      (ref ? titleCase(ref.org) : companyFromHost(pageUrl)) ||
      'Unknown company';
    const role = ctx?.role || armed?.role || ref?.role || parsed.role;
    const msg: LogApplicationMessage = {
      type: 'log-application',
      ref,
      app: {
        company,
        role,
        url: ref?.canonicalUrl ?? pageUrl,
        posting_key: ref?.key ?? ctx?.key ?? urlPostingKey(pageUrl),
        source: ctx?.source ?? rules.ats,
      },
    };
    try {
      const result = (await browser.runtime.sendMessage(msg)) as LogResult;
      showToast(result);
    } catch (e) {
      console.error('Primora: could not reach the extension', e);
    }
  }
}

function safe<T>(fn?: () => T): T | null {
  try {
    return fn?.() ?? null;
  } catch {
    return null;
  }
}

async function safeAsync<T>(fn?: () => Promise<T>): Promise<T | null> {
  try {
    return (await fn?.()) ?? null;
  } catch {
    return null;
  }
}

/** Visible fields a person fills in (not buttons or hidden inputs). */
function visibleFieldCount(): number {
  const fields = document.querySelectorAll(
    'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]):not([type="image"]), textarea, select',
  );
  let n = 0;
  for (const f of fields) if ((f as HTMLElement).getClientRects().length > 0) n++;
  return n;
}

/** Page text including shadow DOM (open roots; closed ones too in Firefox content scripts). */
function pageText(): string {
  const parts = [document.body?.innerText ?? ''];
  const walk = (root: Document | ShadowRoot, depth: number) => {
    if (depth > 5) return;
    for (const el of root.querySelectorAll('*')) {
      if (el.hasAttribute('data-primora-toast')) continue; // our own toast
      const sr = (el as Element & { openOrClosedShadowRoot?: ShadowRoot | null }).openOrClosedShadowRoot ?? el.shadowRoot;
      if (sr) {
        parts.push(sr.textContent ?? '');
        walk(sr, depth + 1);
      }
    }
  };
  walk(document, 0);
  return parts.join('\n');
}

function titleCase(slug: string): string {
  return slug.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

/** Trimmed text of the first matching element, if any. */
export function firstText(selectors: string[]): string | null {
  for (const sel of selectors) {
    const t = document.querySelector(sel)?.textContent?.replace(/\s+/g, ' ').trim();
    if (t) return t;
  }
  return null;
}

function showToast(result: LogResult) {
  const what = result.role ? `${result.role} at ${result.company}` : result.company;
  const text = result.ok
    ? result.duplicate
      ? `Primora: already logged ${what}`
      : `Primora logged: ${what}`
    : result.reason === 'signed-out'
      ? `Primora saved ${what} for later. Sign in from the toolbar icon to sync it.`
      : `Primora couldn't reach the server; ${what} is queued and will retry in a few minutes.`;

  const host = document.createElement('div');
  host.dataset.primoraToast = '';
  const shadow = host.attachShadow({ mode: 'closed' });
  // Built with DOM calls rather than innerHTML (Firefox add-on review flags innerHTML).
  const style = document.createElement('style');
  style.textContent = `
    .toast { position: fixed; z-index: 2147483647; right: 16px; bottom: 16px; max-width: 360px;
      padding: 12px 14px; border-radius: 4px; font: 14px/1.4 system-ui, sans-serif;
      color: #2f2737; background: ${result.ok ? '#f5bccd' : '#fbe2d3'};
      border: 1px solid #4a3f55; box-shadow: 3px 3px 0 #4a3f55;
      animation: in .2s ease-out; }
    @keyframes in { from { opacity: 0; transform: translateY(8px); } }`;
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.setAttribute('role', 'status');
  toast.textContent = text;
  shadow.append(style, toast);
  document.documentElement.appendChild(host);
  setTimeout(() => host.remove(), 6000);
}
