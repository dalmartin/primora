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
  isAutoGhosted,
  parsePostingUrl,
  sortByPriority,
  urlPostingKey,
  type Application,
  type Source,
  type Status,
} from '../../../shared/applications';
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

  if (session === undefined) return <div className="signin-wrap muted">Loading…</div>;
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
        className="signin panel ornate"
        onSubmit={(e) => {
          e.preventDefault();
          void run('in');
        }}
      >
        <span className="monogram big" aria-hidden="true">P</span>
        <h1>Primora</h1>
        <hr className="orn-rule" />
        <p className="tagline">Every application you submit, logged. The promising ones on top.</p>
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

type SortKey = 'company' | 'role' | 'status' | 'applied' | 'source' | 'updated';
type Sort = { key: SortKey; dir: 1 | -1 };
const COLUMNS: { key: SortKey; label: string }[] = [
  { key: 'company', label: 'Company' },
  { key: 'role', label: 'Role' },
  { key: 'status', label: 'Status' },
  { key: 'applied', label: 'Applied' },
  { key: 'source', label: 'Source' },
];

/** Sort a copy. Status sorts by priority (offers first), then newest first, like the old groups. */
function sortApps(apps: Application[], key: SortKey, dir: 1 | -1): Application[] {
  const base = sortByPriority(apps);
  if (key === 'status') return dir === 1 ? base : [...base].reverse();
  const val = (a: Application): string | number =>
    key === 'applied' || key === 'updated'
      ? new Date(key === 'applied' ? a.applied_at : a.status_updated_at).getTime()
      : key === 'source'
        ? (SOURCE_LABEL[a.source] ?? a.source).toLowerCase()
        : (a[key] ?? '').toLowerCase();
  // Newest first is the natural "ascending" for dates.
  const d = key === 'applied' || key === 'updated' ? -dir : dir;
  return base.sort((a, b) => {
    const x = val(a), y = val(b);
    if (x === '' && y !== '') return 1;
    if (y === '' && x !== '') return -1;
    return x < y ? -d : x > y ? d : 0;
  });
}

/** The sort menu (the only way to sort on phones, where the table has no header row). */
const SORT_OPTIONS: { label: string; sort: Sort }[] = [
  { label: 'Furthest along', sort: { key: 'status', dir: 1 } },
  { label: 'Newest applied', sort: { key: 'applied', dir: 1 } },
  { label: 'Oldest applied', sort: { key: 'applied', dir: -1 } },
  { label: 'Recently updated', sort: { key: 'updated', dir: 1 } },
  { label: 'Company A–Z', sort: { key: 'company', dir: 1 } },
  { label: 'Company Z–A', sort: { key: 'company', dir: -1 } },
];

/** "Applied within" choices, in days; 0 = any time. */
const WITHIN = [0, 7, 30, 90] as const;
type Within = (typeof WITHIN)[number];
const withinLabel = (d: Within) => (d === 0 ? 'Any time' : `Last ${d} days`);
const sourceLabel = (s: Source) => (s === 'manual' ? 'Added by hand' : (SOURCE_LABEL[s] ?? s));

/** Toggle one value in a Set (returns a new Set, for state). */
function toggled<T>(set: Set<T>, v: T): Set<T> {
  const next = new Set(set);
  if (next.has(v)) next.delete(v);
  else next.add(v);
  return next;
}

function Dashboard({ session }: { session: Session }) {
  const [apps, setApps] = useState<Application[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  // Filters. An empty set means "any".
  const [stages, setStages] = useState<Set<Status>>(new Set());
  const [sources, setSources] = useState<Set<Source>>(new Set());
  const [within, setWithin] = useState<Within>(0);
  const [resumeFilter, setResumeFilter] = useState<string>('any'); // 'any' | 'none' | resume id
  const [editing, setEditing] = useState<Application | 'new' | null>(null);
  const [resumes, setResumes] = useState<Resume[]>([]);
  const [sort, setSort] = useState<Sort>({ key: 'status', dir: 1 });
  const search = useRef<HTMLInputElement>(null);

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
    // "/" jumps to search, unless you're already typing somewhere.
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key === '/' && !e.metaKey && !e.ctrlKey && !t.closest('input, textarea, select, [contenteditable]')) {
        e.preventDefault();
        search.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('keydown', onKey);
    };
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

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const v = (apps ?? []).filter(
      (a) =>
        (stages.size === 0 || stages.has(effectiveStatus(a))) &&
        (sources.size === 0 || sources.has(a.source)) &&
        (within === 0 || daysSince(a.applied_at) <= within) &&
        (resumeFilter === 'any' || (resumeFilter === 'none' ? !a.resume_id : a.resume_id === resumeFilter)) &&
        (!q || a.company.toLowerCase().includes(q) || (a.role ?? '').toLowerCase().includes(q)),
    );
    return sortApps(v, sort.key, sort.dir);
  }, [apps, query, stages, sources, within, resumeFilter, sort]);

  /** Sources that actually appear, so the menu only offers useful choices. */
  const presentSources = useMemo(
    () => [...new Set((apps ?? []).map((a) => a.source))].sort((x, y) => sourceLabel(x).localeCompare(sourceLabel(y))),
    [apps],
  );

  /** Active filters other than stages, as removable chips. */
  const chips: { key: string; label: string; clear: () => void }[] = [
    ...[...sources].map((s) => ({ key: `src-${s}`, label: sourceLabel(s), clear: () => setSources((p) => toggled(p, s)) })),
    ...(within ? [{ key: 'within', label: withinLabel(within), clear: () => setWithin(0) }] : []),
    ...(resumeFilter !== 'any'
      ? [{
          key: 'resume',
          label: resumeFilter === 'none' ? 'No resume' : (resumeById.get(resumeFilter)?.file_name ?? 'Resume'),
          clear: () => setResumeFilter('any'),
        }]
      : []),
  ];
  const filtered = stages.size > 0 || chips.length > 0 || query.trim() !== '';
  const clearAll = () => {
    setStages(new Set());
    setSources(new Set());
    setWithin(0);
    setResumeFilter('any');
    setQuery('');
  };

  const saveNew = async (v: FormValues) => {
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
    setEditing(null);
    void load();
    return null;
  };

  const saveEdit = async (app: Application, v: FormValues) => {
    // Status changed: restart the clock. Untouched since applying: the clock follows the new date.
    const clock =
      v.status !== app.status
        ? { status_updated_at: new Date().toISOString() }
        : app.status_updated_at === app.applied_at
          ? { status_updated_at: v.applied_at }
          : {};
    await patch(app.id, { ...v, ...clock });
    setEditing(null);
    return null;
  };

  const heading =
    stages.size === 0
      ? 'All applications'
      : stages.size <= 2
        ? PRIORITY.filter((s) => stages.has(s)).map((s) => STATUS_LABEL[s]).join(' & ')
        : `${stages.size} stages`;

  return (
    <div className="shell">
      <aside className="side">
        <div className="brand">
          <span className="monogram" aria-hidden="true">P</span>
          <span className="wordmark">Primora</span>
        </div>

        <fieldset className="filters">
          <legend className="eyebrow">Stages</legend>
          <button className="filter" aria-pressed={stages.size === 0} onClick={() => setStages(new Set())}>
            <span>All</span>
            <span className="num">{apps?.length ?? 0}</span>
          </button>
          {PRIORITY.map((s) => (
            <label key={s} className={`filter f-${s}`} data-on={stages.has(s) || undefined}>
              <span>
                <input
                  type="checkbox"
                  className="check"
                  checked={stages.has(s)}
                  onChange={() => setStages((p) => toggled(p, s))}
                />
                <i className={`dot st-${s}`} aria-hidden="true" />
                {STATUS_LABEL[s]}
              </span>
              <span className="num">{counts[s]}</span>
            </label>
          ))}
        </fieldset>

        <hr className="orn-rule side-rule" />

        <SideResumes resumes={resumes} stats={resumeStats} />

        <div className="side-foot">
          <span className="muted small who" title={session.user.email}>
            {session.user.email}
          </span>
          <button className="btn btn-ghost small" onClick={() => supabase.auth.signOut()}>
            Sign out
          </button>
        </div>
      </aside>

      <main className="main">
        <header className="main-head">
          <div>
            <h1>{heading}</h1>
            {apps && (
              <p className="subtitle">
                <span className="num">{visible.length}</span> shown
                {filtered ? <> of <span className="num">{apps.length}</span></> : null}
                {counts.interview + counts.offer > 0 && (
                  <>
                    {' '}· <span className="num">{counts.interview}</span> interviewing ·{' '}
                    <span className="num">{counts.offer}</span> {counts.offer === 1 ? 'offer' : 'offers'}
                  </>
                )}
              </p>
            )}
          </div>
          <div className="toolbar">
            <label className="search-wrap">
              <span className="sr-only">Search</span>
              <input
                ref={search}
                className="search"
                placeholder="Search company or role"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <kbd aria-hidden="true">/</kbd>
            </label>
            <FilterMenu
              active={chips.length}
              sources={presentSources}
              selectedSources={sources}
              onSource={(s) => setSources((p) => toggled(p, s))}
              within={within}
              onWithin={setWithin}
              resumes={resumes}
              resumeFilter={resumeFilter}
              onResume={setResumeFilter}
            />
            <label className="sort-wrap">
              <span className="sr-only">Sort by</span>
              <select
                className="sort-select"
                value={SORT_OPTIONS.findIndex((o) => o.sort.key === sort.key && o.sort.dir === sort.dir)}
                onChange={(e) => setSort(SORT_OPTIONS[Number(e.target.value)]?.sort ?? sort)}
              >
                {SORT_OPTIONS.findIndex((o) => o.sort.key === sort.key && o.sort.dir === sort.dir) === -1 && (
                  <option value={-1}>Custom sort</option>
                )}
                {SORT_OPTIONS.map((o, i) => (
                  <option key={o.label} value={i}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            <button className="btn btn-primary" onClick={() => setEditing('new')}>
              Add application
            </button>
          </div>
        </header>

        {(chips.length > 0 || stages.size > 0) && (
          <ul className="chips" aria-label="Active filters">
            {PRIORITY.filter((s) => stages.has(s)).map((s) => (
              <li key={s}>
                <button className="chip" onClick={() => setStages((p) => toggled(p, s))} aria-label={`Remove ${STATUS_LABEL[s]}`}>
                  <i className={`dot st-${s}`} aria-hidden="true" />
                  {STATUS_LABEL[s]}
                  <span className="x" aria-hidden="true" />
                </button>
              </li>
            ))}
            {chips.map((c) => (
              <li key={c.key}>
                <button className="chip" onClick={c.clear} aria-label={`Remove ${c.label}`}>
                  {c.label}
                  <span className="x" aria-hidden="true" />
                </button>
              </li>
            ))}
            <li>
              <button className="link-btn small" onClick={clearAll}>
                Clear all
              </button>
            </li>
          </ul>
        )}

        {error && <p className="error">{error}</p>}

        {apps === null ? (
          <p className="muted">Loading…</p>
        ) : apps.length === 0 ? (
          <EmptyState />
        ) : (
          <section className="panel ornate table-panel">
            <div className="scroll-x">
            <table className="apps">
              <thead>
                <tr>
                  {COLUMNS.map((c) => (
                    <th
                      key={c.key}
                      className={`c-${c.key}`}
                      aria-sort={sort.key === c.key ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined}
                    >
                      <button
                        className="sort"
                        onClick={() => setSort((p) => ({ key: c.key, dir: p.key === c.key ? (-p.dir as 1 | -1) : 1 }))}
                      >
                        {c.label}
                        <span className="sort-mark" aria-hidden="true" />
                      </button>
                    </th>
                  ))}
                  <th className="c-resume">Resume</th>
                  <th className="c-actions">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {visible.map((a) => (
                  <Row
                    key={a.id}
                    app={a}
                    resume={a.resume_id ? resumeById.get(a.resume_id) : undefined}
                    onStatus={setStatus}
                    onPatch={patch}
                    onEdit={() => setEditing(a)}
                    onDelete={remove}
                    onAttach={attachResume}
                  />
                ))}
              </tbody>
            </table>
            </div>
            {visible.length === 0 && (
              <p className="muted none">
                Nothing matches.{' '}
                <button className="link-btn" onClick={clearAll}>
                  Clear filters
                </button>
              </p>
            )}
          </section>
        )}

        <ResumeResults resumes={resumes} stats={resumeStats} />
      </main>

      {editing && (
        <EditDialog
          title={editing === 'new' ? 'Add an application' : 'Edit application'}
          initial={editing === 'new' ? undefined : editing}
          onCancel={() => setEditing(null)}
          onSave={(v) => (editing === 'new' ? saveNew(v) : saveEdit(editing, v))}
        />
      )}
    </div>
  );
}

/** "Filters" button with a drop-down panel: applied date, source, resume. Closes on outside click or Escape. */
function FilterMenu(props: {
  active: number;
  sources: Source[];
  selectedSources: Set<Source>;
  onSource: (s: Source) => void;
  within: Within;
  onWithin: (d: Within) => void;
  resumes: Resume[];
  resumeFilter: string;
  onResume: (v: string) => void;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (e: Event) => {
      const d = ref.current;
      if (!d?.open) return;
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !d.contains(e.target as Node)) d.open = false;
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', close);
    };
  }, []);
  return (
    <details className="filter-menu" ref={ref}>
      <summary className="btn">
        Filters{props.active > 0 && <span className="badge num">{props.active}</span>}
      </summary>
      <div className="panel ornate filter-panel">
        <fieldset>
          <legend className="eyebrow">Applied</legend>
          <div className="segmented">
            {WITHIN.map((d) => (
              <label key={d} data-on={props.within === d || undefined}>
                <input type="radio" name="within" checked={props.within === d} onChange={() => props.onWithin(d)} />
                {d === 0 ? 'Any time' : `${d} days`}
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="eyebrow">Source</legend>
          <div className="check-list">
            {props.sources.map((s) => (
              <label key={s}>
                <input type="checkbox" className="check" checked={props.selectedSources.has(s)} onChange={() => props.onSource(s)} />
                {sourceLabel(s)}
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="eyebrow">Resume</legend>
          <select value={props.resumeFilter} onChange={(e) => props.onResume(e.target.value)}>
            <option value="any">Any resume</option>
            <option value="none">No resume attached</option>
            {props.resumes.map((r) => (
              <option key={r.id} value={r.id}>
                {r.file_name}
              </option>
            ))}
          </select>
        </fieldset>
      </div>
    </details>
  );
}

/** Sidebar summary: one small bar per resume (newest first), linking to the full results. */
function SideResumes({ resumes, stats }: { resumes: Resume[]; stats: Map<string, ResumeStats> }) {
  const max = Math.max(1, ...resumes.map((r) => stats.get(r.id)?.total ?? 0));
  const version = useMemo(() => {
    const oldest = [...resumes].sort((a, b) => a.created_at.localeCompare(b.created_at));
    return new Map(oldest.map((r, i) => [r.id, i + 1]));
  }, [resumes]);
  return (
    <section className="side-resumes">
      <p className="eyebrow">Resumes</p>
      {resumes.length === 0 ? (
        <p className="muted small">Saved when you submit an application with one.</p>
      ) : (
        <ul>
          {resumes.slice(0, 4).map((r) => {
            const s = stats.get(r.id) ?? emptyStats();
            return (
              <li key={r.id}>
                <div className="mini-head">
                  <span className="mini-name" title={r.file_name}>
                    <span className="hit-ver">v{version.get(r.id)}</span> {r.file_name}
                  </span>
                  <span className="num small muted">{s.rate === null ? '–' : pct(s.rate)}</span>
                </div>
                <div className="mini-bar" aria-hidden="true">
                  {SEGMENTS.map((g) => {
                    const n = g.parts.reduce((t, o) => t + s.counts[o], 0);
                    return n ? <span key={g.key} className={`seg seg-${g.key}`} style={{ width: `${(n / max) * 100}%` }} /> : null;
                  })}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <a className="small" href="#resumes">
        See all results
      </a>
    </section>
  );
}

function EmptyState() {
  return (
    <div className="panel ornate empty">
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
    <section className="panel ornate resume-list" id="resumes">
      <div className="resume-head">
        <h2>Resume results</h2>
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
            <div className="scroll-x">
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
            </div>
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
  onEdit,
  onDelete,
  onAttach,
}: {
  app: Application;
  resume?: Resume;
  onStatus: (id: string, s: Status) => void;
  onPatch: (id: string, c: Partial<Application>) => Promise<void>;
  onEdit: () => void;
  onDelete: (id: string) => void;
  onAttach: (id: string, f: File) => Promise<string | null>;
}) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const shown = effectiveStatus(app);
  const days = daysSince(app.applied_at);

  return (
    <tr>
      <td className="c-company">
        <span className="company">{app.company}</span>
      </td>
      <td className="c-role">
        <div className="role">
          {app.url ? (
            <a href={app.url} target="_blank" rel="noreferrer">
              {app.role || 'Posting'}
            </a>
          ) : (
            app.role || <span className="muted">Role not set</span>
          )}
        </div>
        {app.notes && <div className="notes muted small" title={app.notes}>{app.notes}</div>}
      </td>
      <td className="c-status">
        <select
          className={`status-select st-${shown}`}
          value={shown}
          onChange={(e) => onStatus(app.id, e.target.value as Status)}
          aria-label={`Status for ${app.company}`}
        >
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {STATUS_LABEL[s]}
            </option>
          ))}
        </select>
        {isAutoGhosted(app) && (
          <span className="ghost-note small">
            Quiet {daysSince(app.status_updated_at)}d{' '}
            <button
              className="link-btn"
              title={`Reset the ${GHOST_AFTER_DAYS}-day clock`}
              onClick={() => onPatch(app.id, { status_updated_at: new Date().toISOString() })}
            >
              Still alive
            </button>
          </span>
        )}
      </td>
      <td className="c-applied num" title={new Date(app.applied_at).toLocaleString()}>
        {dateFmt.format(new Date(app.applied_at))}
        <span className="muted small">{days === 0 ? 'today' : `${days}d ago`}</span>
      </td>
      <td className="c-source muted">{SOURCE_LABEL[app.source] ?? app.source}</td>
      <td className="c-resume">
        <div className="resume-line small">
          {resume ? (
            <>
              <button className="link-btn" onClick={() => openResume(resume)} title={`Open ${resume.file_name}`}>
                {resume.file_name}
              </button>
              <span className="on-hover">
                <ResumePicker label="Change" onPick={(f) => onAttach(app.id, f)} />
              </span>
            </>
          ) : (
            <ResumePicker label="Attach" onPick={(f) => onAttach(app.id, f)} />
          )}
        </div>
      </td>
      <td className="c-actions">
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
          <span className="row on-hover">
            <button className="btn btn-ghost small" onClick={onEdit}>
              Edit
            </button>
            <button className="btn btn-ghost small" onClick={() => setConfirmDelete(true)}>
              Delete
            </button>
          </span>
        )}
      </td>
    </tr>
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

/** Add / edit form in a modal dialog. Escape or Cancel closes it. */
function EditDialog({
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
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  return (
    <dialog ref={dialog} className="panel ornate edit-dialog" onClose={onCancel} aria-label={title}>
    <form
      className="edit-form"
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
    </dialog>
  );
}
