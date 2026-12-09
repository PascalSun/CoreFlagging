"use client";

// "AI credit & keys" (PascalSun/Groundwork#1219): the person's AI credit this month, a top-up (always there while
// Stripe is set up, staff too), their top-ups and this month's spending, their own model keys (add, edit, delete,
// test: the platform's one key store, so a key added here works in every app) and the model the chat starts on.
// One page, the same file in the hub, MineTrace, CoreFlagging and GeoThought (change all four); each app gives it its
// name, its way to sign in and its links. It talks to the platform through this site's /api/ai-credit routes, and a
// payment comes back here (?topup=success|cancel). Keys never reach the page: only their last four characters.

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import {
  ArrowLeft, Check, CircleCheck, CreditCard, Cpu, KeyRound, Loader2, Pencil, Plus, Receipt, Trash2, Wallet, X, Zap,
} from "lucide-react";
import { authToken, isAuthed, isVerified, refreshAccessToken } from "@/lib/auth";
import {
  aud, creditFor, KEY_PRESETS, parseAmount, startTopUp, topUpLanded, topUpReturn, withoutTopUp,
  type AICredit, type OwnEndpoint, type TopUpInfo,
} from "@/lib/ai/credit";
import {
  creditSummary, dateLabel, keyHint, keyProblem, loadMine, loadTopUps, providerOf, readStartModel, saveKey, spendRows,
  stateLabel, testKey, writeStartModel, type KeyDraft, type TopUpRow,
} from "@/lib/ai/account";

const PANEL = "min-w-0 rounded-3xl border border-white/60 bg-white/95 p-5 shadow-[0_8px_30px_rgba(15,23,42,0.06)] ring-1 ring-slate-900/5 backdrop-blur-xl sm:p-6";
const BTN = "inline-flex h-9 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-[13px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 disabled:opacity-50";
const PRIMARY = `${BTN} bg-slate-900 text-white hover:bg-slate-700`;
const QUIET = `${BTN} border border-slate-200 bg-white text-slate-800 hover:border-slate-400`;
const DANGER = `${BTN} bg-rose-600 text-white hover:bg-rose-700`;
const FIELD = "mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-[14px] text-slate-900 outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-100";
const H2 = "flex items-center gap-2 text-[17px] font-semibold tracking-tight text-slate-900";

type Model = { id: string; label: string; model: string };
const PAID_BEFORE = "topup.paidBefore";
const POLL_MS = 3000, POLLS = 6;

export type AiAccountProps = {
  /** this app's name, as the back link says it ("Back to MineTrace") */
  appName: string;
  /** this app's home */
  homeHref: string;
  /** where this app's sign-in opens (signed out, or not verified yet); without it the page points home */
  signInHref?: string;
  /** the chat's start model can be picked (the apps with the chat's model picker) */
  chatStart?: boolean;
  /** more model settings (GeoThought's: what reads and chats, house models for staff): a link, or a button that opens them */
  moreSettings?: { href?: string; onOpen?: () => void; label: string; text: string };
};

export function AiAccountPage({ appName, homeHref, signInHref, chatStart = false, moreSettings }: AiAccountProps) {
  const authed = useSyncExternalStore(() => () => {}, () => isAuthed(), () => null);
  const verified = useSyncExternalStore(() => () => {}, () => isVerified(), () => null);
  const [credit, setCredit] = useState<AICredit | null>(null);
  const [keys, setKeys] = useState<OwnEndpoint[]>([]);
  const [rows, setRows] = useState<TopUpRow[] | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  const token = useCallback(async () => authToken() ?? (await refreshAccessToken().catch(() => null)), []);
  const load = useCallback(async () => {
    const t = await token();
    if (!t) { setLoaded(true); return null; }
    let [mine, list] = await Promise.all([loadMine(t), loadTopUps(t)]);
    if (!mine?.credit) {
      // most often a sign-in token that has run out (the platform answers 401 and the credit comes back empty):
      // refresh it once and ask again, as the rest of the app does
      const fresh = await refreshAccessToken().catch(() => null);
      if (fresh) [mine, list] = await Promise.all([loadMine(fresh), loadTopUps(fresh)]);
    }
    if (mine) { setCredit(mine.credit); setKeys(mine.endpoints ?? []); }
    if (list) setRows(list);
    setFailed(!mine);
    setLoaded(true);
    return mine?.credit ?? null;
  }, [token]);
  useEffect(() => { if (authed && verified) { const t = setTimeout(() => { void load(); }, 0); return () => clearTimeout(t); } }, [authed, verified, load]);

  // after the lists are in, go to the part the address names (#topup, #keys …)
  useEffect(() => {
    if (!loaded) return;
    const id = window.location.hash.slice(1);
    if (id) document.getElementById(id)?.scrollIntoView({ block: "start" });
  }, [loaded]);

  if (authed === false || verified === false) {
    return (
      <Frame appName={appName} homeHref={homeHref}>
        <div className={`${PANEL} mx-auto mt-6 max-w-lg text-center`}>
          <span className="mx-auto grid size-12 place-items-center rounded-2xl bg-sky-50 text-sky-700"><Wallet size={22} /></span>
          <h2 className="mt-4 text-xl font-semibold text-slate-900">{authed === false ? "Sign in to see your AI credit" : "Confirm your email first"}</h2>
          <p className="mt-2 text-[14px] leading-relaxed text-slate-600">
            Your AI credit, top-ups and your own model keys are kept with your account and work in every app on the platform.
          </p>
          <div className="mt-5 flex justify-center">
            {signInHref ? <a href={signInHref} className={PRIMARY}>{authed === false ? "Sign in" : "Verify my email"}</a>
              : <a href={homeHref} className={PRIMARY}>Back to {appName}</a>}
          </div>
        </div>
      </Frame>
    );
  }

  return (
    <Frame appName={appName} homeHref={homeHref}>
      <TopUpNotice credit={credit} reload={load} />
      {!loaded ? (
        <p className="mt-8 flex items-center gap-2 text-[14px] text-slate-500"><Loader2 size={16} className="animate-spin" /> Reading your account…</p>
      ) : failed ? (
        <p role="alert" className="mt-8 rounded-2xl bg-rose-50 px-4 py-3 text-[14px] text-rose-700">The platform did not answer. Try again in a minute.</p>
      ) : (
        <div className="mt-6 grid gap-5 lg:grid-cols-2">
          <CreditPanel credit={credit} />
          <TopUpPanel topup={credit?.topup ?? null} token={token} />
          <HistoryPanel rows={rows ?? []} credit={credit} />
          <KeysPanel keys={keys} setKeys={setKeys} token={token} more={moreSettings} />
          {chatStart && <StartModelPanel keys={keys} />}
        </div>
      )}
    </Frame>
  );
}

function Frame({ appName, homeHref, children }: { appName: string; homeHref: string; children: React.ReactNode }) {
  return (
    <section className="mx-auto w-full max-w-5xl px-4 pb-24 pt-6 sm:px-6 sm:pt-10">
      {/* the head sits on a panel too, so it reads the same on an app's light or dark ground */}
      <header className={PANEL}>
        <a href={homeHref} className="inline-flex items-center gap-1.5 text-[13px] font-medium text-slate-500 hover:text-slate-900"><ArrowLeft size={14} /> Back to {appName}</a>
        <h1 className="mt-2 text-[28px] font-semibold leading-tight tracking-tight text-slate-900 sm:text-[34px]">AI credit &amp; keys</h1>
        <p className="mt-1.5 max-w-2xl text-[14.5px] leading-relaxed text-slate-600">
          One account across the map, MineTrace, CoreFlagging and GeoThought: your free credit each month, top-ups, and your
          own model keys. The local model on our own GPUs is always free.
        </p>
      </header>
      {children}
    </section>
  );
}

function Tile({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: string }) {
  return (
    <div className="rounded-2xl bg-slate-50 px-3.5 py-3 ring-1 ring-slate-900/5">
      <p className="text-[11.5px] font-medium uppercase tracking-wide text-slate-500">{label}</p>
      <p className={`mt-0.5 text-[20px] font-semibold tabular-nums ${tone ?? "text-slate-900"}`}>{value}</p>
      {sub && <p className="text-[12px] text-slate-500">{sub}</p>}
    </div>
  );
}

function CreditPanel({ credit }: { credit: AICredit | null }) {
  const s = creditSummary(credit);
  const spend = spendRows(credit);
  return (
    <section id="credit" aria-labelledby="credit-h" className={`${PANEL} scroll-mt-24`}>
      <h2 id="credit-h" className={H2}><Zap size={17} className="text-amber-500" /> Credit this month</h2>
      {!s ? <p className="mt-3 text-[14px] text-slate-500">Not known right now.</p> : (
        <>
          <div className="mt-4 grid grid-cols-2 gap-2.5">
            <Tile label="Free credit" value={s.free} sub={s.unlimited ? "Staff: the cloud model has no limit" : `Renews on ${s.renews}`} />
            <Tile label="Used" value={s.used} sub="Every app together" />
            {s.left != null && <Tile label="Left" value={s.left} tone={s.past ? "text-rose-600" : undefined} sub={s.past ? "Used up this month" : undefined} />}
            <Tile label="Top-up balance" value={s.balance} sub={credit?.topup?.using ? "In use now" : "Never expires"} tone="text-emerald-700" />
          </div>
          <p className="mt-3 text-[12.5px] leading-relaxed text-slate-500">
            The free credit is spent first each month, then your top-up balance. The local model and your own keys never count.
          </p>
          {spend.length > 0 && (
            <ul className="mt-3 divide-y divide-slate-900/5 rounded-2xl ring-1 ring-slate-900/5">
              {spend.map((r) => (
                <li key={r.app} className="flex items-center justify-between px-3.5 py-2 text-[13.5px]"><span className="text-slate-700">{r.app}</span><span className="tabular-nums text-slate-900">{r.amount}</span></li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

function TopUpPanel({ topup, token }: { topup: TopUpInfo | null; token: () => Promise<string | null> }) {
  const packs = topup?.packs?.length ? topup.packs : [10, 25, 50];
  const [pick, setPick] = useState<number | "other">(packs[0]);
  const [other, setOther] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const typed = pick === "other" && topup ? parseAmount(other, topup.min, topup.max) : null;
  const amount = pick === "other" ? (typed?.ok ? typed.amount : null) : pick;
  const pay = async () => {
    if (amount == null || !topup) { setError(typed && !typed.ok ? typed.error : "Pick an amount."); return; }
    const t = await token();
    if (!t) { setError("Sign in to top up."); return; }
    setBusy(true); setError(null);
    const got = await startTopUp({ token: t, amount, returnTo: withoutTopUp(window.location.href.split("#")[0]) });
    if ("url" in got) {
      try { sessionStorage.setItem(PAID_BEFORE, String(topup.paid ?? 0)); } catch { /* storage blocked */ }
      window.location.assign(got.url);
      return;
    }
    setBusy(false); setError(got.error);
  };
  const chip = (on: boolean) => `rounded-2xl px-3 py-2.5 text-left text-[14px] ring-1 transition-colors ${on ? "bg-slate-900 text-white ring-slate-900" : "bg-white text-slate-900 ring-slate-200 hover:ring-slate-400"}`;
  return (
    <section id="topup" aria-labelledby="topup-h" className={`${PANEL} scroll-mt-24`}>
      <h2 id="topup-h" className={H2}><CreditCard size={17} className="text-sky-600" /> Top up</h2>
      {!topup ? (
        <p className="mt-3 text-[14px] text-slate-500">Your credit did not load, so a top-up cannot start. Reload the page, or sign out and in again.</p>
      ) : !topup.on ? (
        <p className="mt-3 text-[14px] text-slate-500">Top-ups are not available right now.</p>
      ) : (
        <>
          <p className="mt-1 text-[13.5px] leading-relaxed text-slate-600">Buy credit for the cloud model in every app. It never expires; unused credit can be refunded.</p>
          <div role="radiogroup" aria-label="Amount" className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {packs.map((p) => (
              <button key={p} type="button" role="radio" aria-checked={pick === p} onClick={() => { setPick(p); setError(null); }} className={chip(pick === p)}>
                <span className="block font-semibold">{aud(p)}</span>
                <span className={`block text-[11.5px] ${pick === p ? "text-white/70" : "text-slate-500"}`}>≈ {aud(creditFor(p, topup.fee, true))} of use</span>
              </button>
            ))}
            <button type="button" role="radio" aria-checked={pick === "other"} onClick={() => { setPick("other"); setError(null); }} className={chip(pick === "other")}>
              <span className="block font-semibold">Other</span>
              <span className={`block text-[11.5px] ${pick === "other" ? "text-white/70" : "text-slate-500"}`}>{aud(topup.min)} to {aud(topup.max)}</span>
            </button>
          </div>
          {pick === "other" && (
            <label className="mt-3 block text-[12.5px] font-medium text-slate-600">Amount (A$)
              <input value={other} onChange={(e) => { setOther(e.target.value); setError(null); }} inputMode="decimal" placeholder="20" className={FIELD} />
            </label>
          )}
          <p className="mt-3 text-[12px] leading-relaxed text-slate-500">
            {amount != null && <>You pay {aud(amount)}, GST included. About {aud(creditFor(amount, topup.fee, true))} of it goes to model use in Australia ({aud(creditFor(amount, topup.fee, false))} from outside Australia, with no GST). </>}
            The rest covers running the platform. Payment is by Stripe, AI4WA&nbsp;PTY&nbsp;LTD.
          </p>
          {error && <p role="alert" className="mt-2 text-[13px] text-rose-600">{error}</p>}
          <div className="mt-4 flex justify-end">
            <button type="button" onClick={pay} disabled={busy || amount == null} className={PRIMARY} data-testid="account-topup-pay">
              {busy ? <Loader2 size={15} className="animate-spin" /> : <CreditCard size={15} />} {busy ? "Opening Stripe…" : amount != null ? `Top up ${aud(amount)}` : "Top up"}
            </button>
          </div>
        </>
      )}
    </section>
  );
}

const TONE: Record<string, string> = {
  paid: "bg-emerald-50 text-emerald-700", pending: "bg-amber-50 text-amber-700", refunded: "bg-slate-100 text-slate-600",
  partly_refunded: "bg-sky-50 text-sky-700", failed: "bg-rose-50 text-rose-700", expired: "bg-slate-100 text-slate-500",
};

function HistoryPanel({ rows, credit }: { rows: TopUpRow[]; credit: AICredit | null }) {
  return (
    <section id="history" aria-labelledby="history-h" className={`${PANEL} scroll-mt-24 lg:col-span-2`}>
      <h2 id="history-h" className={H2}><Receipt size={17} className="text-slate-500" /> Your top-ups</h2>
      {rows.length === 0 ? (
        <p className="mt-3 text-[14px] text-slate-500">None yet.{credit?.topup?.on ? " A top-up shows here once Stripe confirms it." : ""}</p>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[560px] text-left text-[13.5px]">
            <thead>
              <tr className="text-[11.5px] uppercase tracking-wide text-slate-500">
                {["Date", "Paid", "GST", "Credit", "Used", "Left", "State"].map((h) => <th key={h} className="px-2 py-1.5 font-medium">{h}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-900/5">
              {rows.map((r) => (
                <tr key={r.id} className="tabular-nums text-slate-800">
                  <td className="px-2 py-2">{dateLabel(r.paid_at ?? r.created)}</td>
                  <td className="px-2 py-2">{r.paid ? aud(r.paid) : aud(r.amount)}{r.refunded > 0 && <span className="block text-[11.5px] text-slate-500">{aud(r.refunded)} refunded</span>}</td>
                  <td className="px-2 py-2">{aud(r.gst)}</td>
                  <td className="px-2 py-2">{aud(r.credit)}</td>
                  <td className="px-2 py-2">{aud(r.used)}</td>
                  <td className="px-2 py-2 font-semibold">{aud(r.left)}</td>
                  <td className="px-2 py-2"><span className={`inline-flex rounded-full px-2 py-0.5 text-[11.5px] font-semibold ${TONE[r.state] ?? TONE.expired}`}>{stateLabel(r.state)}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-3 text-[12px] text-slate-500">Stripe emails a receipt for each payment. For a refund of unused credit, contact us.</p>
    </section>
  );
}

const EMPTY: KeyDraft = { name: "", base_url: KEY_PRESETS[0].base, model: KEY_PRESETS[0].model, api_key: "" };

function KeysPanel({ keys, setKeys, token, more }: {
  keys: OwnEndpoint[]; setKeys: (k: OwnEndpoint[]) => void; token: () => Promise<string | null>; more?: AiAccountProps["moreSettings"];
}) {
  const [form, setForm] = useState<{ id?: string; draft: KeyDraft; preset: string } | null>(null);
  const [confirm, setConfirm] = useState<OwnEndpoint | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tests, setTests] = useState<Record<string, { ok: boolean; text: string }>>({});

  const run = async (what: string, f: (t: string) => Promise<{ endpoints: OwnEndpoint[] } | { error: string }>) => {
    const t = await token();
    if (!t) { setError("Sign in again."); return false; }
    setBusy(what); setError(null);
    const got = await f(t);
    setBusy(null);
    if ("error" in got) { setError(got.error); return false; }
    setKeys(got.endpoints);
    return true;
  };
  const save = async () => {
    if (!form) return;
    const why = keyProblem(form.draft, !!form.id);
    if (why) { setError(why); return; }
    if (await run("save", (t) => saveKey({ token: t, id: form.id, draft: form.draft }))) setForm(null);
  };
  const remove = async (e: OwnEndpoint) => {
    if (await run(`del:${e.id}`, (t) => saveKey({ token: t, id: e.id, remove: true }))) setConfirm(null);
  };
  const test = async (e: OwnEndpoint) => {
    const t = await token();
    if (!t) return;
    setBusy(`test:${e.id}`);
    const r = await testKey({ token: t, id: e.id });
    setTests((x) => ({ ...x, [e.id]: r }));
    setBusy(null);
  };
  const preset = (k: string) => {
    const p = KEY_PRESETS.find((x) => x.key === k) ?? KEY_PRESETS[0];
    setForm((f) => f && { ...f, preset: k, draft: { ...f.draft, base_url: p.base, model: p.model } });
  };
  const hint = KEY_PRESETS.find((x) => x.key === form?.preset)?.hint ?? "";
  const editing = keys.find((k) => k.id === form?.id);

  return (
    <section id="keys" aria-labelledby="keys-h" className={`${PANEL} scroll-mt-24 lg:col-span-2`}>
      <div className="flex items-center justify-between gap-3">
        <h2 id="keys-h" className={H2}><KeyRound size={17} className="text-violet-600" /> Your own API keys</h2>
        {!form && <button type="button" onClick={() => { setForm({ draft: EMPTY, preset: KEY_PRESETS[0].key }); setError(null); }} className={QUIET}><Plus size={14} /> Add a key</button>}
      </div>
      <p className="mt-1 text-[13.5px] leading-relaxed text-slate-600">
        Any OpenAI-compatible API. Kept encrypted on the platform, never shown again, and chats on it never count against your credit.
      </p>
      {keys.length === 0 && !form && <p className="mt-4 rounded-2xl border-2 border-dashed border-slate-200 px-4 py-5 text-center text-[13.5px] text-slate-500">No keys yet.</p>}
      {keys.length > 0 && (
        <ul className="mt-4 divide-y divide-slate-900/5 rounded-2xl ring-1 ring-slate-900/5">
          {keys.map((k) => (
            <li key={k.id} className="px-3.5 py-3">
              <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
                <div className="min-w-0 flex-1 basis-48">
                  <p className="truncate text-[14px] font-semibold text-slate-900">{k.name}</p>
                  <p className="truncate text-[12.5px] text-slate-500">{providerOf(k.host)} · {k.model} · <span className="font-mono">{keyHint(k.key)}</span></p>
                  {tests[k.id] && <p className={`mt-0.5 text-[12px] ${tests[k.id].ok ? "text-emerald-700" : "text-rose-600"}`}>{tests[k.id].text}</p>}
                </div>
                <div className="flex gap-1.5">
                  <button type="button" onClick={() => test(k)} disabled={!!busy} className={QUIET} aria-label={`Test ${k.name}`}>
                    {busy === `test:${k.id}` ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Test
                  </button>
                  <button type="button" onClick={() => { setForm({ id: k.id, draft: { name: k.name, base_url: k.base_url ?? "", model: k.model, api_key: "" }, preset: "" }); setError(null); }} className={QUIET} aria-label={`Edit ${k.name}`}><Pencil size={14} /> Edit</button>
                  <button type="button" onClick={() => setConfirm(k)} className={QUIET} aria-label={`Delete ${k.name}`}><Trash2 size={14} /></button>
                </div>
              </div>
              {confirm?.id === k.id && (
                <div role="alertdialog" aria-label={`Delete ${k.name}`} className="mt-2.5 flex flex-wrap items-center gap-2 rounded-xl bg-rose-50 px-3 py-2.5 text-[13px] text-rose-900">
                  <span className="flex-1">Delete “{k.name}”? Chats and reads picked on it go back to the cloud model.</span>
                  <button type="button" onClick={() => setConfirm(null)} className={QUIET}>Cancel</button>
                  <button type="button" onClick={() => remove(k)} disabled={!!busy} className={DANGER}>{busy === `del:${k.id}` ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />} Delete</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {form && (
        <form onSubmit={(e) => { e.preventDefault(); void save(); }} className="mt-4 grid gap-2.5 rounded-2xl bg-slate-50 p-4 ring-1 ring-slate-900/5 text-[12.5px] font-medium text-slate-600" aria-label={form.id ? "Edit a key" : "Add a key"}>
          <p className="text-[14px] font-semibold text-slate-900">{form.id ? `Edit “${editing?.name ?? ""}”` : "Add a key"}</p>
          {!form.id && (
            <label>Provider
              <select value={form.preset} onChange={(e) => preset(e.target.value)} className={FIELD}>
                {KEY_PRESETS.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
              </select>
            </label>
          )}
          <label>Name <input value={form.draft.name} onChange={(e) => setForm({ ...form, draft: { ...form.draft, name: e.target.value } })} maxLength={80} placeholder="My OpenRouter" className={FIELD} /></label>
          <label>Base URL <input value={form.draft.base_url} onChange={(e) => setForm({ ...form, draft: { ...form.draft, base_url: e.target.value } })} inputMode="url" className={FIELD} /></label>
          <label>Model <input value={form.draft.model} onChange={(e) => setForm({ ...form, draft: { ...form.draft, model: e.target.value } })} className={FIELD} /></label>
          <label>API key
            <input value={form.draft.api_key} onChange={(e) => setForm({ ...form, draft: { ...form.draft, api_key: e.target.value } })} type="password" autoComplete="off"
              placeholder={form.id ? `Leave empty to keep ${keyHint(editing?.key ?? "")}` : hint} className={FIELD} />
          </label>
          {error && <p role="alert" className="text-[13px] text-rose-600">{error}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => { setForm(null); setError(null); }} className={QUIET}>Cancel</button>
            <button type="submit" disabled={busy === "save"} className={PRIMARY}>{busy === "save" ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} {form.id ? "Save" : "Add the key"}</button>
          </div>
        </form>
      )}
      {!form && error && <p role="alert" className="mt-2 text-[13px] text-rose-600">{error}</p>}
      {more && (
        <p className="mt-4 text-[12.5px] leading-relaxed text-slate-500">{more.text}{" "}
          {more.onOpen ? <button type="button" onClick={more.onOpen} className="font-semibold text-sky-700 hover:underline">{more.label}</button>
            : <a href={more.href} className="font-semibold text-sky-700 hover:underline">{more.label}</a>}
        </p>
      )}
    </section>
  );
}

function StartModelPanel({ keys }: { keys: OwnEndpoint[] }) {
  const [models, setModels] = useState<Model[] | null>(null);
  const [pick, setPick] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    let live = true;
    fetch("/api/chat-models").then((r) => (r.ok ? r.json() : null)).then((d: { default: string; options: Model[] } | null) => {
      if (!live || !d) return;
      setModels(d.options);
      setPick(readStartModel() ?? d.default);
    }).catch(() => {});
    return () => { live = false; };
  }, []);
  if (!models) return null;
  const all: Model[] = [...models, ...keys.map((k) => ({ id: `own:${k.id}`, label: k.name, model: `Your key · ${k.model}` }))];
  const choose = (id: string) => { setPick(id); setSaved(writeStartModel(id)); };
  return (
    <section id="model" aria-labelledby="model-h" className={`${PANEL} scroll-mt-24 lg:col-span-2`}>
      <h2 id="model-h" className={H2}><Cpu size={17} className="text-slate-500" /> The model the chat starts on</h2>
      <p className="mt-1 text-[13.5px] text-slate-600">On this device. You can change it in the chat at any time.</p>
      <div role="radiogroup" aria-label="Start model" className="mt-3 grid gap-1.5 sm:grid-cols-2">
        {all.map((m) => (
          <button key={m.id} type="button" role="radio" aria-checked={pick === m.id} onClick={() => choose(m.id)}
            className={`flex items-center gap-3 rounded-2xl px-3.5 py-2.5 text-left ring-1 transition-colors ${pick === m.id ? "bg-slate-900 text-white ring-slate-900" : "bg-white text-slate-900 ring-slate-200 hover:ring-slate-400"}`}>
            <span className="min-w-0 flex-1"><span className="block text-[14px] font-semibold">{m.label}</span><span className={`block truncate text-[12px] ${pick === m.id ? "text-white/70" : "text-slate-500"}`}>{m.model}</span></span>
            {pick === m.id && <Check size={16} />}
          </button>
        ))}
      </div>
      {saved && <p className="mt-2 text-[12px] text-emerald-700">Saved. The chat starts on it next time it opens.</p>}
    </section>
  );
}

/** Back from Stripe: a notice, and the account read again until the payment lands. */
function TopUpNotice({ credit, reload }: { credit: AICredit | null; reload: () => Promise<AICredit | null> }) {
  const [phase, setPhase] = useState<"success" | "cancel" | "landed" | "waiting" | null>(null);
  useEffect(() => {
    const r = topUpReturn(window.location.search);
    if (!r) return;
    let live = true, polls = 0;
    let before: { paid: number } | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = async () => {
      polls += 1;
      const c = await reload();
      if (!live) return;
      if (topUpLanded(before, c?.topup)) { setPhase("landed"); return; }
      if (polls >= POLLS) { setPhase("waiting"); return; }
      timer = setTimeout(check, POLL_MS);
    };
    timer = setTimeout(() => {
      try { window.history.replaceState(window.history.state, "", withoutTopUp(window.location.href)); } catch { /* not allowed */ }
      try {
        const paid = sessionStorage.getItem(PAID_BEFORE);
        sessionStorage.removeItem(PAID_BEFORE);
        before = { paid: paid != null && Number.isFinite(Number(paid)) ? Number(paid) : 0 };
      } catch { before = { paid: 0 }; }
      setPhase(r);
      if (r === "success") timer = setTimeout(check, POLL_MS);
    }, 0);
    return () => { live = false; if (timer) clearTimeout(timer); };
  }, [reload]);
  if (!phase) return null;
  const text = phase === "cancel" ? "Payment cancelled. Nothing was charged."
    : phase === "landed" ? `Your top-up is in. Top-up balance: ${aud(credit?.topup?.balance ?? 0)}.`
    : phase === "waiting" ? "Payment received. Stripe has not confirmed it yet; your credit is added as soon as it does."
    : "Payment received; your credit is added once Stripe confirms.";
  return (
    <div role="status" data-testid="topup-return" className="mt-5 flex items-start gap-2.5 rounded-2xl bg-emerald-50 px-4 py-3 text-[14px] text-emerald-900 ring-1 ring-emerald-200">
      {phase === "cancel" ? <X size={17} className="mt-0.5 shrink-0 text-slate-500" /> : <CircleCheck size={17} className="mt-0.5 shrink-0 text-emerald-600" />}
      <p className="flex-1">{text}</p>
      <button type="button" onClick={() => setPhase(null)} aria-label="Close" className="text-emerald-700 hover:text-emerald-900"><X size={15} /></button>
    </div>
  );
}
