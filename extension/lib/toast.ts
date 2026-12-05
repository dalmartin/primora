import type { AttachResult, LogResult } from './messages';
import { MAX_RESUME_BYTES, RESUME_ACCEPT, resumeMime } from '../../shared/resumes';
import { fileToBase64 } from './resume-capture';

/** With a resume there's nothing to do, so it goes quickly; without one, time to add it. */
const SHOW_MS = 8000;
const SHOW_NO_RESUME_MS = 30000;

/** The in-page confirmation after a submit, with "Add resume" when none was caught. */
export function showToast(result: LogResult) {
  const what = result.role ? `${result.role} at ${result.company}` : result.company;
  const headline = result.ok
    ? result.duplicate
      ? `Primora: already logged ${what}`
      : `Primora logged: ${what}`
    : result.reason === 'signed-out'
      ? `Primora saved ${what} for later. Sign in from the toolbar icon to sync it.`
      : `Primora couldn't reach the server; ${what} is queued and will retry in a few minutes.`;

  const host = document.createElement('div');
  host.dataset.primoraToast = '';
  // Open so tests can reach it; nothing in here is secret, and the page can't fill a file picker.
  const shadow = host.attachShadow({ mode: 'open' });
  // Built with DOM calls rather than innerHTML (Firefox add-on review flags innerHTML).
  const style = document.createElement('style');
  style.textContent = `
    .toast { position: fixed; z-index: 2147483647; right: 16px; bottom: 16px; width: 340px;
      padding: 12px 14px; border-radius: 4px; font: 14px/1.4 system-ui, sans-serif;
      color: #2f2737; background: ${result.ok ? '#f5bccd' : '#fbe2d3'};
      border: 1px solid #4a3f55; box-shadow: 3px 3px 0 #4a3f55;
      animation: in .2s ease-out; }
    .top { display: flex; gap: 8px; align-items: flex-start; }
    .headline { flex: 1; }
    .resume { display: flex; gap: 8px; align-items: center; margin-top: 8px; padding-top: 8px;
      border-top: 1px solid rgba(74, 63, 85, .3); font-size: 13px; }
    .resume span { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    button { font: inherit; color: inherit; cursor: pointer; }
    .add { padding: 4px 10px; border-radius: 4px; border: 1px solid #4a3f55; background: #fff8fa;
      box-shadow: 2px 2px 0 #4a3f55; font-size: 13px; white-space: nowrap; }
    .add:active { transform: translate(1px, 1px); box-shadow: 1px 1px 0 #4a3f55; }
    .add:disabled { opacity: .6; cursor: default; }
    .close { border: 0; background: none; padding: 0 2px; font-size: 18px; line-height: 1; }
    .err { color: #8a1c1c; }
    @keyframes in { from { opacity: 0; transform: translateY(8px); } }`;

  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.setAttribute('role', 'status');

  const top = document.createElement('div');
  top.className = 'top';
  const text = document.createElement('div');
  text.className = 'headline';
  text.textContent = headline;
  const close = document.createElement('button');
  close.className = 'close';
  close.setAttribute('aria-label', 'Close');
  close.textContent = '×';
  close.onclick = () => host.remove();
  top.append(text, close);

  const line = document.createElement('div');
  line.className = 'resume';
  const label = document.createElement('span');
  line.append(label);

  let timer: number | undefined;
  const hideIn = (ms: number) => {
    clearTimeout(timer);
    timer = window.setTimeout(() => host.remove(), ms);
  };
  // Never vanish under the pointer.
  toast.onmouseenter = () => clearTimeout(timer);
  toast.onmouseleave = () => hideIn(4000);

  if (result.resume) {
    label.textContent = `Resume: ${result.resume}`;
    label.title = result.resume;
  } else {
    label.textContent = 'No resume caught for this one.';
    const picker = document.createElement('input');
    picker.type = 'file';
    picker.accept = RESUME_ACCEPT;
    picker.hidden = true;
    const add = document.createElement('button');
    add.className = 'add';
    add.textContent = 'Add resume';
    add.onclick = () => picker.click();
    picker.onchange = async () => {
      const file = picker.files?.[0];
      if (!file) return;
      const mime = resumeMime(file.name, file.type);
      if (!mime || file.size === 0 || file.size > MAX_RESUME_BYTES) {
        label.textContent = 'Pick a PDF or Word file under 10 MB.';
        label.className = 'err';
        return;
      }
      add.disabled = true;
      label.className = '';
      label.textContent = 'Saving…';
      try {
        const data = await fileToBase64(file);
        const res = (await browser.runtime.sendMessage({
          type: 'attach-resume',
          postingKey: result.posting_key,
          file: { name: file.name, type: mime, data },
        })) as AttachResult;
        if (res.ok) {
          label.textContent = res.queued ? `Resume saved for later: ${res.file_name}` : `Resume saved: ${res.file_name}`;
          add.remove();
          hideIn(5000);
        } else {
          label.textContent = res.error;
          label.className = 'err';
          add.disabled = false;
        }
      } catch (e) {
        console.error('Primora: resume upload failed', e);
        label.textContent = 'Couldn’t reach Primora. Attach it from the dashboard.';
        label.className = 'err';
        add.disabled = false;
      }
    };
    line.append(add, picker);
  }

  toast.append(top, line);
  shadow.append(style, toast);
  document.documentElement.appendChild(host);
  hideIn(result.resume ? SHOW_MS : SHOW_NO_RESUME_MS);
}
