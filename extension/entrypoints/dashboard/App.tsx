import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import {
  GHOST_AFTER_DAYS,
  PRIORITY,
  STATUSES,
  SOURCE_LABEL,
  STATUS_LABEL,
  TABLE,
  daysSince,
  effectiveStatus,
  groupByPriority,
  isAutoGhosted,
  parsePostingUrl,
  urlPostingKey,
  type Application,
  type Status,
} from '../../../shared/applications';
import { THEMES, applyTheme, savedTheme, type ThemeName } from '../../../shared/theme';
import {
  MAX_RESUME_BYTES,
  RESUMES_TABLE,
  RESUME_ACCEPT,
  formatSize,
  resumeMime,
  type Resume,
} from '../../../shared/resumes';
import { resumeUrl, saveResume } from '@/lib/resumes';
import {
  LOW_SAMPLE,
  OUTCOME_LABEL,
  emptyStats,
  statsByResume,
  type Outcome,
  type ResumeStats,
} from '../../../shared/resume-stats';

export default function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    // Signing in or out from the popup only changes extension storage; re-read the session from there.
    const onStorage = (_changes: unknown, area: string) => {
      if (area === 'local') supabase.auth.getSession().then(({ data }) => setSession(data.session));
    };
    browser.storage.onChanged.addListener(onStorage);
    return () => {
      data.subscription.unsubscribe();
      browser.storage.onChanged.removeListener(onStorage);
    };
  }, []);

  if (session === undefined) return <div className="page muted">Loading…</div>;
  return session ? <Dashboard session={session} /> : <SignIn />;
}

function SignIn() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);

  const run = async (mode: 'in' | 'up') => {
    setBusy(true);
    setMsg(null);
    const { data, error } =
      mode === 'in'
        ? await supabase.auth.signInWithPassword({ email, password })
        : await supabase.auth.signUp({ email, password });
    setBusy(false);
    if (error) setMsg({ text: error.message, error: true });
    else if (mode === 'up' && !data.session) setMsg({ text: 'Check your email to confirm, then sign in.' });
  };

  // Same flow as the popup: the background script runs the identity window.
  const google = async () => {
    setMsg({ text: 'Opening Google sign-in…' });
    const res = (await browser.runtime.sendMessage({ type: 'sign-in-google' })) as { ok?: boolean; error?: string };
    if (res?.error) setMsg({ text: res.error, error: true });
  };

  return (
    <div className="signin-wrap">
      <form
        className="signin card"
        onSubmit={(e) => {
          e.preventDefault();
          void run('in');
        }}
      >
        <h1>Primora</h1>
        <p className="muted">Every application you submit, logged. The promising ones on top.</p>
        <input type="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        <input
          type="password"
          placeholder="Password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          minLength={6}
        />
        <div className="row">
          <button className="btn btn-primary grow" disabled={busy}>
            Sign in
          </button>
          <button type="button" className="btn grow" disabled={busy} onClick={() => run('up')}>
            Create account
          </button>
        </div>
        <button type="button" className="btn" onClick={google}>
          Continue with Google
        </button>
        {msg && <p className={msg.error ? 'error' : 'muted'}>{msg.text}</p>}
      </form>
    </div>
  );
}

function Dashboard({ session }: { session: Session }) {
  const [apps, setApps] = useState<Application[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Status | 'all'>('all');
  const [adding, setAdding] = useState(false);
  const [resumes, setResumes] = useState<Resume[]>([]);
  const [showResumes, setShowResumes] = useState(false);

  const load = useCallback(async () => {
    const [a, r] = await Promise.all([
      supabase.from(TABLE).select('*'),
      supabase.from(RESUMES_TABLE).select('*').order('created_at', { ascending: false }),
    ]);
    if (a.error || r.error) setError((a.error ?? r.error)!.message);
    else {
      setError(null);
      setApps(a.data as Application[]);
      setResumes(r.data as Resume[]);
    }
  }, []);

  const resumeById = useMemo(() => new Map(resumes.map((r) => [r.id, r])), [resumes]);
  const resumeStats = useMemo(() => statsByResume(apps ?? []), [apps]);

  /** Save the file (once per distinct file) and point the application at it. */
  const attachResume = async (appId: string, file: File): Promise<string | null> => {
    const mime = resumeMime(file.name, file.type);
    if (!mime || file.size === 0 || file.size > MAX_RESUME_BYTES) return 'Pick a PDF or Word file under 10 MB.';
    try {
      const r = await saveResume(session.user.id, { bytes: new Uint8Array(await file.arrayBuffer()), name: file.name, mime });
      setResumes((prev) => (prev.some((x) => x.id === r.id) ? prev : [r, ...prev]));
      await patch(appId, { resume_id: r.id });
      return null;
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  };

  useEffect(() => {
    void load();
    // Pick up applications the extension logged while this tab was in the background.
    const onFocus = () => void load();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [load]);

  const patch = async (id: string, changes: Partial<Application>) => {
    setApps((prev) => prev?.map((a) => (a.id === id ? { ...a, ...changes } : a)) ?? null);
    // Read the row back: the database sets furthest_stage (resume hits) from the status.
    const { data, error } = await supabase.from(TABLE).update(changes).eq('id', id).select().single();
    if (error) {
      setError(error.message);
      void load();
    } else if (data) {
      setApps((prev) => prev?.map((a) => (a.id === id ? (data as Application) : a)) ?? null);
    }
  };

  // Always restart the clock, so picking "Applied" on an auto-ghosted row revives it.
  const setStatus = (id: string, status: Status) => patch(id, { status, status_updated_at: new Date().toISOString() });

  const remove = async (id: string) => {
    setApps((prev) => prev?.filter((a) => a.id !== id) ?? null);
    const { error } = await supabase.from(TABLE).delete().eq('id', id);
    if (error) {
      setError(error.message);
      void load();
    }
  };

  const counts = useMemo(() => {
    const c = Object.fromEntries(STATUSES.map((s) => [s, 0])) as Record<Status, number>;
    for (const a of apps ?? []) c[effectiveStatus(a)]++;
    return c;
  }, [apps]);

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const visible = (apps ?? []).filter(
      (a) =>
        (filter === 'all' || effectiveStatus(a) === filter) &&
        (!q || a.company.toLowerCase().includes(q) || (a.role ?? '').toLowerCase().includes(q)),
    );
    return groupByPriority(visible);
  }, [apps, query, filter]);

  return (
    <div className="page">
      <header className="topbar">
        <h1>Primora</h1>
        <div className="row">
          <ThemePicker />
          <span className="muted small">{session.user.email}</span>
          <button className="btn btn-ghost" onClick={() => supabase.auth.signOut()}>
            Sign out
          </button>
        </div>
      </header>

      <div className="summary">
        <button className={`chip ${filter === 'all' ? 'chip-on' : ''}`} onClick={() => setFilter('all')}>
          All <b>{apps?.length ?? 0}</b>
        </button>
        {PRIORITY.map((s) => (
          <button
            key={s}
            className={`chip st-${s} ${filter === s ? 'chip-on' : ''}`}
            onClick={() => setFilter(filter === s ? 'all' : s)}
          >
            {STATUS_LABEL[s]} <b>{counts[s]}</b>
          </button>
        ))}
      </div>

      <div className="toolbar">
        <input
          className="search"
          placeholder="Search company or role"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button className={`btn ${showResumes ? 'chip-on' : ''}`} onClick={() => setShowResumes(!showResumes)}>
          Resumes <b>{resumes.length}</b>
        </button>
        <button className="btn btn-primary" onClick={() => setAdding(true)} disabled={adding}>
          + Add application
        </button>
      </div>

      {showResumes && <ResumeResults resumes={resumes} stats={resumeStats} />}

      {error && <p className="error">{error}</p>}

      {adding && (
        <EditForm
          title="Add an application"
          onCancel={() => setAdding(false)}
          onSave={async (v) => {
            const ref = v.url ? parsePostingUrl(v.url) : null;
            const { error } = await supabase.from(TABLE).insert({
              user_id: session.user.id,
              company: v.company,
              role: v.role,
              url: v.url,
              notes: v.notes,
              applied_at: v.applied_at,
              // The ghost clock starts when you applied, not when you logged it.
              status_updated_at: v.applied_at,
              status: v.status,
              posting_key: ref?.key ?? (v.url ? urlPostingKey(v.url) : `manual:${crypto.randomUUID()}`),
              source: 'manual',
            });
            if (error) return error.code === '23505' ? 'You already logged this posting.' : error.message;
            setAdding(false);
            void load();
            return null;
          }}
        />
      )}

      {apps === null ? (
        <p className="muted">Loading…</p>
      ) : apps.length === 0 ? (
        <EmptyState />
      ) : groups.length === 0 ? (
        <p className="muted">Nothing matches.</p>
      ) : (
        groups.map((g) => (
          <section key={g.status} className="group">
            <h2>
              <span className={`status-pill st-${g.status}`}>{STATUS_LABEL[g.status]}</span>
              <span className="muted">{g.apps.length}</span>
            </h2>
            <ul className="rows">
              {g.apps.map((a) => (
                <Row
                  key={a.id}
                  app={a}
                  resume={a.resume_id ? resumeById.get(a.resume_id) : undefined}
                  onStatus={setStatus}
                  onPatch={patch}
                  onDelete={remove}
                  onAttach={attachResume}
                />
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}

function ThemePicker() {
  const [theme, setTheme] = useState<ThemeName>(savedTheme);
  return (
    <select
      className="theme-select small"
      value={theme}
      aria-label="Theme"
      onChange={(e) => {
        const t = e.target.value as ThemeName;
        applyTheme(t, true);
        setTheme(t);
      }}
    >
      {(Object.keys(THEMES) as ThemeName[]).map((t) => (
        <option key={t} value={t}>
          {THEMES[t].label}
        </option>
      ))}
    </select>
  );
}

function EmptyState() {
  return (
    <div className="card empty">
      <h2>No applications yet</h2>
      <p className="muted">
        With the extension installed, submit an application on Greenhouse, Ashby, Workday, Eightfold, Indeed or
        Glassdoor Easy Apply and it shows up here on its own, with the resume you uploaded. Anywhere else, click the
        Primora icon and hit "I applied". You can also add one by hand above.
      </p>
    </div>
  );
}

const dateFmt = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

/** Open a stored resume in a new tab (a short-lived signed link). */
async function openResume(r: Resume) {
  try {
    await browser.tabs.create({ url: await resumeUrl(r) });
  } catch (e) {
    alert(`Couldn't open ${r.file_name}: ${e instanceof Error ? e.message : e}`);
  }
}

/** Bar segments, best first. Rejected and no response share the gray "no hit" segment. */
const SEGMENTS: { key: string; label: string; parts: Outcome[] }[] = [
  { key: 'offer', label: 'Offer', parts: ['offer'] },
  { key: 'interview', label: 'Interview', parts: ['interview'] },
  { key: 'oa', label: 'OA', parts: ['oa'] },
  { key: 'miss', label: 'No hit', parts: ['rejected', 'no_response'] },
  { key: 'wait', label: 'Waiting', parts: ['waiting'] },
];

const pct = (r: number) => `${Math.round(r * 100)}%`;

function segmentText(s: ResumeStats, parts: Outcome[]): string {
  return parts
    .filter((o) => s.counts[o] > 0)
    .map((o) => `${OUTCOME_LABEL[o]}: ${s.counts[o]}`)
    .join(' · ');
}

/** "3 / 12 hits" and the rate, or why there's no rate yet. */
function hitSummary(s: ResumeStats): string {
  if (s.total === 0) return 'Not used yet';
  if (s.settled === 0) return `${s.total} waiting`;
  return `${s.hits} / ${s.settled} hits · ${pct(s.rate!)}`;
}

/**
 * Resumes with how their applications went: one bar per resume (length = applications sent with
 * it), split into hits by stage, no hit, and waiting. Newest first, so it reads like a history.
 */
function ResumeResults({ resumes, stats }: { resumes: Resume[]; stats: Map<string, ResumeStats> }) {
  const [table, setTable] = useState(false);
  const [tip, setTip] = useState<{ id: string; left: number; text: string } | null>(null);
  // Data changed under the pointer (status edit, reload): drop the old tooltip.
  useEffect(() => setTip(null), [stats]);
  const version = useMemo(() => {
    const oldest = [...resumes].sort((a, b) => a.created_at.localeCompare(b.created_at));
    return new Map(oldest.map((r, i) => [r.id, i + 1]));
  }, [resumes]);
  const max = Math.max(1, ...resumes.map((r) => stats.get(r.id)?.total ?? 0));

  return (
    <section className="card resume-list">
      <div className="resume-head">
        <h2>Resumes</h2>
        {resumes.length > 0 && (
          <>
            <ul className="hit-legend" aria-label="Legend">
              {SEGMENTS.map((g) => (
                <li key={g.key}>
                  <span className={`swatch seg-${g.key}`} />
                  {g.label}
                </li>
              ))}
            </ul>
            <button className="link-btn small" onClick={() => setTable(!table)}>
              {table ? 'Show chart' : 'Show table'}
            </button>
          </>
        )}
      </div>
      {resumes.length === 0 ? (
        <p className="muted">
          None yet. The resume you upload on an application form is saved here when you submit, once per distinct file.
        </p>
      ) : (
        <>
          <p className="muted small">
            A hit is an application that reached an OA, interview or offer, even if it ended later. Ones with no answer
            yet count as waiting until {GHOST_AFTER_DAYS} days, then as no response.
          </p>
          {table ? (
            <table className="hit-table">
              <thead>
                <tr>
                  <th>Resume</th>
                  <th>Applications</th>
                  {(['offer', 'interview', 'oa', 'rejected', 'no_response', 'waiting'] as Outcome[]).map((o) => (
                    <th key={o}>{OUTCOME_LABEL[o]}</th>
                  ))}
                  <th>Hit rate</th>
                </tr>
              </thead>
              <tbody>
                {resumes.map((r) => {
                  const s = stats.get(r.id) ?? emptyStats();
                  return (
                    <tr key={r.id}>
                      <td>
                        v{version.get(r.id)} {r.file_name}
                      </td>
                      <td>{s.total}</td>
                      {(['offer', 'interview', 'oa', 'rejected', 'no_response', 'waiting'] as Outcome[]).map((o) => (
                        <td key={o}>{s.counts[o]}</td>
                      ))}
                      <td>{s.rate === null ? '–' : `${pct(s.rate)} (${s.hits}/${s.settled})`}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <ul className="hit-rows">
              {resumes.map((r) => {
                const s = stats.get(r.id) ?? emptyStats();
                const summary = hitSummary(s);
                const notes = [
                  s.settled > 0 && s.counts.waiting > 0 ? `${s.counts.waiting} waiting` : null,
                  s.settled > 0 && s.lowSample ? 'low sample' : null,
                ].filter(Boolean);
                return (
                  <li key={r.id} className="hit-row">
                    <div className="hit-name">
                      <span className="hit-ver">v{version.get(r.id)}</span>
                      <button className="link-btn" onClick={() => openResume(r)} title={`Open ${r.file_name}`}>
                        {r.file_name}
                      </button>
                      <span className="muted small">
                        {dateFmt.format(new Date(r.created_at))} · {formatSize(r.size_bytes)}
                      </span>
                    </div>
                    <div
                      className="hit-bar"
                      role="img"
                      aria-label={`${r.file_name}: ${s.total} applications. ${summary}. ${segmentText(s, [
                        'offer', 'interview', 'oa', 'rejected', 'no_response', 'waiting',
                      ])}`}
                      onMouseLeave={() => setTip(null)}
                    >
                      {SEGMENTS.map((g) => {
                        const n = g.parts.reduce((t, o) => t + s.counts[o], 0);
                        if (!n) return null;
                        const text = segmentText(s, g.parts);
                        const show = (e: React.SyntheticEvent<HTMLElement>) => {
                          const el = e.currentTarget;
                          setTip({ id: r.id, left: el.offsetLeft + el.offsetWidth / 2, text });
                        };
                        return (
                          <span
                            key={g.key}
                            className={`seg seg-${g.key}`}
                            style={{ width: `${(n / max) * 100}%` }}
                            tabIndex={0}
                            aria-label={text}
                            onMouseEnter={show}
                            onFocus={show}
                            onBlur={() => setTip(null)}
                          />
                        );
                      })}
                      {tip?.id === r.id && (
                        <div className="hit-tip" style={{ left: tip.left }} role="tooltip">
                          {tip.text}
                        </div>
                      )}
                    </div>
                    <div className="hit-figure">
                      <span className={s.settled ? 'hit-value' : 'muted'}>{summary}</span>
                      {notes.length > 0 && (
                        <span className="muted small" title={s.lowSample ? `Fewer than ${LOW_SAMPLE} with a result` : undefined}>
                          {notes.join(' · ')}
                        </span>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

/** "Attach resume" / "Change": a button that opens a file picker. */
function ResumePicker({ label, onPick }: { label: string; onPick: (f: File) => Promise<string | null> }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <button className="btn btn-ghost small" disabled={busy} onClick={() => input.current?.click()}>
        {busy ? 'Saving…' : label}
      </button>
      <input
        ref={input}
        type="file"
        accept={RESUME_ACCEPT}
        hidden
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          setBusy(true);
          setError(await onPick(f));
          setBusy(false);
        }}
      />
      {error && <span className="error small">{error}</span>}
    </>
  );
}

function Row({
  app,
  resume,
  onStatus,
  onPatch,
  onDelete,
  onAttach,
}: {
  app: Application;
  resume?: Resume;
  onStatus: (id: string, s: Status) => void;
  onPatch: (id: string, c: Partial<Application>) => Promise<void>;
  onDelete: (id: string) => void;
  onAttach: (id: string, f: File) => Promise<string | null>;
}) {
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const shown = effectiveStatus(app);
  const days = daysSince(app.applied_at);

  if (editing) {
    return (
      <li>
        <EditForm
          title="Edit application"
          initial={app}
          onCancel={() => setEditing(false)}
          onSave={async (v) => {
            // Status changed: restart the clock. Untouched since applying: the clock follows the new date.
            const clock =
              v.status !== app.status
                ? { status_updated_at: new Date().toISOString() }
                : app.status_updated_at === app.applied_at
                  ? { status_updated_at: v.applied_at }
                  : {};
            await onPatch(app.id, { ...v, ...clock });
            setEditing(false);
            return null;
          }}
        />
      </li>
    );
  }

  return (
    <li className="row-item">
      <div className="row-main">
        <div className="company">{app.company}</div>
        <div className="role">
          {app.url ? (
            <a href={app.url} target="_blank" rel="noreferrer">
              {app.role || 'Posting'}
            </a>
          ) : (
            app.role || <span className="muted">Role not set</span>
          )}
        </div>
        {app.notes && <div className="notes muted small">{app.notes}</div>}
        <div className="resume-line small">
          {resume ? (
            <>
              <span className="muted">Resume:</span>
              <button className="link-btn" onClick={() => openResume(resume)} title="Open">
                {resume.file_name}
              </button>
              <ResumePicker label="Change" onPick={(f) => onAttach(app.id, f)} />
            </>
          ) : (
            <ResumePicker label="Attach resume" onPick={(f) => onAttach(app.id, f)} />
          )}
        </div>
      </div>
      <div className="row-meta muted small">
        <span title={new Date(app.applied_at).toLocaleString()}>
          {dateFmt.format(new Date(app.applied_at))} · {days === 0 ? 'today' : `${days}d ago`}
        </span>
        <span className="source">{SOURCE_LABEL[app.source] ?? app.source}</span>
      </div>
      <div className="row-actions">
        <select
          className={`status-select st-${shown}`}
          value={shown}
          onChange={(e) => onStatus(app.id, e.target.value as Status)}
          aria-label="Status"
        >
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {STATUS_LABEL[s]}
            </option>
          ))}
        </select>
        {isAutoGhosted(app) && (
          <span className="ghost-note small">
            No update in {daysSince(app.status_updated_at)} days{' '}
            <button
              className="btn btn-ghost small"
              title={`Reset the ${GHOST_AFTER_DAYS}-day clock`}
              onClick={() => onPatch(app.id, { status_updated_at: new Date().toISOString() })}
            >
              Still alive
            </button>
          </span>
        )}
        {confirmDelete ? (
          <span className="row">
            <button className="btn btn-danger small" onClick={() => onDelete(app.id)}>
              Delete
            </button>
            <button className="btn btn-ghost small" onClick={() => setConfirmDelete(false)}>
              Keep
            </button>
          </span>
        ) : (
          <span className="row">
            <button className="btn btn-ghost small" onClick={() => setEditing(true)}>
              Edit
            </button>
            <button className="btn btn-ghost small" onClick={() => setConfirmDelete(true)}>
              Delete
            </button>
          </span>
        )}
      </div>
    </li>
  );
}

interface FormValues {
  company: string;
  role: string | null;
  url: string | null;
  notes: string | null;
  applied_at: string;
  status: Status;
}

function toDateInput(iso: string) {
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function EditForm({
  title,
  initial,
  onSave,
  onCancel,
}: {
  title: string;
  initial?: Application;
  onSave: (v: FormValues) => Promise<string | null>;
  onCancel: () => void;
}) {
  const [company, setCompany] = useState(initial?.company ?? '');
  const [role, setRole] = useState(initial?.role ?? '');
  const [url, setUrl] = useState(initial?.url ?? '');
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [date, setDate] = useState(toDateInput(initial?.applied_at ?? new Date().toISOString()));
  const [status, setStatus] = useState<Status>(initial?.status ?? 'applied');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <form
      className="card edit-form"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        // Keep the original time of day when only the date changes.
        const base = initial ? new Date(initial.applied_at) : new Date();
        const [y = 0, m = 1, d = 1] = date.split('-').map(Number);
        base.setFullYear(y, m - 1, d);
        const err = await onSave({
          company: company.trim(),
          role: role.trim() || null,
          url: url.trim() || null,
          notes: notes.trim() || null,
          applied_at: base.toISOString(),
          status,
        });
        setBusy(false);
        setError(err);
      }}
    >
      <h3>{title}</h3>
      <div className="form-grid">
        <label>
          Company
          <input value={company} onChange={(e) => setCompany(e.target.value)} required autoFocus />
        </label>
        <label>
          Role
          <input value={role} onChange={(e) => setRole(e.target.value)} />
        </label>
        <label className="wide">
          Posting link
          <input type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" />
        </label>
        <label>
          Applied on
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
        </label>
        <label>
          Status
          <select value={status} onChange={(e) => setStatus(e.target.value as Status)}>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]}
              </option>
            ))}
          </select>
        </label>
        <label className="wide">
          Notes
          <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </label>
      </div>
      {error && <p className="error">{error}</p>}
      <div className="row end">
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          Cancel
        </button>
        <button className="btn btn-primary" disabled={busy || !company.trim()}>
          Save
        </button>
      </div>
    </form>
  );
}
