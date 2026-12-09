"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CheckCircle2, CreditCard, Cpu, KeyRound, Plus, X } from "lucide-react";
import {
  aud, creditFor, dollars, KEY_PRESETS, parseAmount, startTopUp, topUpLanded, topUpOffered, topUpReturn, withoutTopUp,
  type AICredit, type CreditBlock, type OwnEndpoint, type TopUpInfo,
} from "@/lib/ai/credit";
import type { ChatChoice } from "@/components/chat/ModelPicker";

// #1215: what the chat shows when a turn would run on the platform's model key and may not (the person's AI credit is
// used up this month, or the key itself is out of money): two ways on, the local model (our GPUs: free, never counted,
// never blocked) or their own key. And the form
// to add a key, which lands in the platform's one key store (the same keys as GeoThought's Model settings), so one key
// works in every app. #1219: a third way, a paid top-up (Stripe's hosted page), when the platform offers it and our own
// key is working; the pack picker; and the notice back from Stripe. The same file in the hub, MineTrace and
// CoreFlagging: change all three.

const month = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-AU", { day: "numeric", month: "long", timeZone: "Australia/Perth" }) : "the 1st of next month");

/** The note in place of an error: why the cloud model is not answering, and the ways on (the local model, their own
 *  key, and a top-up when it is offered). Picking a model asks again; a top-up opens the pack picker. */
export function CreditChoice({ block, endpoints, local, onPick, onAddKey, topup, onTopUp }: {
  block: Pick<CreditBlock, "why" | "credit" | "resets"> & { topup?: TopUpInfo | null };
  /** the person's own keys */
  endpoints: OwnEndpoint[];
  /** the local model, when it is offered now (else that way is not shown) */
  local?: { label: string; model: string } | null;
  onPick: (c: ChatChoice) => void;
  onAddKey: () => void;
  /** the person's top-ups as the platform last said (fresher than the block's); a top-up is offered only when `on` */
  topup?: TopUpInfo | null;
  onTopUp?: () => void;
}) {
  const house = block.why === "house_key";
  const canTopUp = !!onTopUp && topUpOffered(topup ?? block.topup, block.why);
  const title = house ? "Our cloud model is out of credit for now" : "You have used this month's AI credit";
  const text = house
    ? "The local model on our own GPUs is free and has no limit, or use your own API key. The cloud model comes back once its credit is topped up."
    : `Your ${block.credit != null ? dollars(block.credit) + " " : ""}on our cloud model is spent until ${month(block.resets)}. The local model on our own GPUs is free and has no limit, or use your own API key; neither counts against your credit.${canTopUp ? " Or top up to keep using the cloud model." : ""}`;
  const btn = "inline-flex min-h-8 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-500";
  return (
    <div role="status" data-testid="ai-credit-choice" className="rounded-xl border border-amber-200 bg-amber-50/90 px-3 py-2.5 text-xs text-amber-950">
      <p className="font-semibold">{title}</p>
      <p className="mt-0.5 leading-relaxed text-amber-900/90">{text}</p>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {endpoints.map((e) => (
          <button key={e.id} type="button" onClick={() => onPick(`own:${e.id}`)} className={`${btn} border-amber-300 bg-white text-slate-800 hover:bg-amber-100`}>
            <KeyRound size={12} aria-hidden /> Use {e.name}
          </button>
        ))}
        <button type="button" onClick={onAddKey} className={`${btn} border-amber-300 bg-white text-slate-800 hover:bg-amber-100`}>
          {endpoints.length ? <Plus size={12} aria-hidden /> : <KeyRound size={12} aria-hidden />} {endpoints.length ? "Add another key" : "Use your own key"}
        </button>
        {canTopUp && (
          <button type="button" onClick={onTopUp} data-testid="ai-credit-topup" className={`${btn} border-amber-300 bg-white text-slate-800 hover:bg-amber-100`}>
            <CreditCard size={12} aria-hidden /> Top up
          </button>
        )}
        {local && (
          <button type="button" onClick={() => onPick("local")} className={`${btn} border-slate-900 bg-slate-900 text-white hover:bg-slate-800`}>
            <Cpu size={12} aria-hidden /> Use the local model, free <span className="font-normal text-white/70">· {local.model}</span>
          </button>
        )}
      </div>
    </div>
  );
}

/** Pick a pack (or type another amount) and pay on Stripe's own page; back from it, the app shows TopUpReturn.
 *  `go` takes the page to Stripe (a full-page move; a test passes its own). */
export function TopUpDialog({ token, topup, onClose, go }: {
  token: () => string | null; topup: TopUpInfo; onClose: () => void; go?: (url: string) => void;
}) {
  const packs = topup.packs?.length ? topup.packs : [10, 25, 50];
  const [pick, setPick] = useState<number | "other">(packs[0]);
  const [other, setOther] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => { first.current?.focus(); }, []);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) onClose(); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose, busy]);

  const typed = pick === "other" ? parseAmount(other, topup.min, topup.max) : null;
  const amount = pick === "other" ? (typed?.ok ? typed.amount : null) : pick;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (amount == null) { setError(typed && !typed.ok ? typed.error : "Pick an amount."); return; }
    const t = token();
    if (!t) { setError("Sign in to top up."); return; }
    setBusy(true); setError(null);
    const got = await startTopUp({ token: t, amount, returnTo: window.location.href });
    if ("url" in got) {
      try { sessionStorage.setItem(PAID_BEFORE, String(topup.paid ?? 0)); } catch { /* storage blocked: the notice reads the first credit instead */ }
      (go ?? ((u: string) => window.location.assign(u)))(got.url);
      return;
    }
    setBusy(false); setError(got.error);
  };
  const chip = "rounded-xl border px-3 py-2 text-left text-sm focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-500";
  return createPortal(
    <div className="fixed inset-0 z-[120] grid place-items-center bg-slate-950/30 p-4" onPointerDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <form role="dialog" aria-modal="true" aria-labelledby="topup-title" onSubmit={submit} data-testid="topup-dialog"
        className="w-full max-w-md rounded-2xl bg-white p-4 shadow-2xl ring-1 ring-slate-900/10">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="topup-title" className="text-base font-semibold text-slate-900">Top up your AI credit</h2>
            <p className="mt-0.5 text-xs leading-relaxed text-slate-500">
              For the cloud model in every app (the map, MineTrace, CoreFlagging, GeoThought). Your free credit each month is used
              first, then your top-up. It never expires.
            </p>
          </div>
          <button type="button" onClick={onClose} disabled={busy} aria-label="Close" className="grid size-7 shrink-0 place-items-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600"><X size={15} /></button>
        </div>
        <div role="radiogroup" aria-label="Amount" className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {packs.map((p, i) => (
            <button key={p} ref={i === 0 ? first : undefined} type="button" role="radio" aria-checked={pick === p} onClick={() => { setPick(p); setError(null); }}
              className={`${chip} ${pick === p ? "border-slate-900 bg-slate-900 text-white" : "border-slate-200 bg-white text-slate-800 hover:border-slate-300"}`}>
              <span className="block font-semibold">{aud(p)}</span>
              <span className={`block text-[11px] ${pick === p ? "text-white/70" : "text-slate-500"}`}>≈ {aud(creditFor(p, topup.fee, true))} of use</span>
            </button>
          ))}
          <button type="button" role="radio" aria-checked={pick === "other"} onClick={() => { setPick("other"); setError(null); }}
            className={`${chip} ${pick === "other" ? "border-slate-900 bg-slate-900 text-white" : "border-slate-200 bg-white text-slate-800 hover:border-slate-300"}`}>
            <span className="block font-semibold">Other</span>
            <span className={`block text-[11px] ${pick === "other" ? "text-white/70" : "text-slate-500"}`}>{aud(topup.min)} to {aud(topup.max)}</span>
          </button>
        </div>
        {pick === "other" && (
          <label className="mt-2.5 block text-xs font-medium text-slate-600">Amount (A$)
            <input autoFocus value={other} onChange={(e) => { setOther(e.target.value); setError(null); }} inputMode="decimal" placeholder="20"
              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-slate-800 outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-100" />
          </label>
        )}
        <p className="mt-3 text-[11.5px] leading-relaxed text-slate-500">
          {amount != null ? <>You pay {aud(amount)}, GST included. About {aud(creditFor(amount, topup.fee, true))} of it goes to model use in Australia
            ({aud(creditFor(amount, topup.fee, false))} from outside Australia, with no GST). </> : null}
          The rest covers running the platform. Unused credit can be refunded. Payment is by Stripe, AI4WA&nbsp;PTY&nbsp;LTD.
        </p>
        {error && <p role="alert" className="mt-2 text-xs text-rose-600">{error}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={busy} className="rounded-lg px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-100">Cancel</button>
          <button type="submit" disabled={busy || amount == null} data-testid="topup-pay"
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50">
            <CreditCard size={14} aria-hidden /> {busy ? "Opening Stripe…" : amount != null ? `Pay ${aud(amount)}` : "Pay"}
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}

const POLL_MS = 3000, POLLS = 6;
const PAID_BEFORE = "topup.paidBefore";      // what the person had paid before leaving for Stripe (this tab only)

/** Back from Stripe (?topup=success|cancel on the page): a small notice, and, after a payment, the credit read again a
 *  few times until the platform has it (Stripe's webhook adds it, never this page). The address loses ?topup= at once. */
export function TopUpReturn({ credit, refresh }: { credit: AICredit | null; refresh: () => Promise<void> | void }) {
  const [phase, setPhase] = useState<"success" | "cancel" | null>(null);
  // what they had paid before leaving for Stripe (undefined: not known yet; the first credit read stands for it)
  const [before, setBefore] = useState<TopUpInfo | null | undefined>(undefined);
  const [polls, setPolls] = useState(0);
  useEffect(() => {
    const r = topUpReturn(window.location.search);
    if (!r) return;
    const t = setTimeout(() => {
      try { window.history.replaceState(window.history.state, "", withoutTopUp(window.location.href)); } catch { /* not allowed */ }
      try {
        const paid = sessionStorage.getItem(PAID_BEFORE);
        sessionStorage.removeItem(PAID_BEFORE);
        if (paid != null && Number.isFinite(Number(paid))) setBefore({ paid: Number(paid) } as TopUpInfo);
      } catch { /* storage blocked */ }
      setPhase(r);
    }, 0);
    return () => clearTimeout(t);
  }, []);
  const landed = phase === "success" && before !== undefined && topUpLanded(before, credit?.topup);
  const waiting = phase === "success" && !landed && polls >= POLLS;
  // read the credit again every few seconds until the platform counts the payment (or we stop asking)
  useEffect(() => {
    if (phase !== "success" || landed || polls >= POLLS) return;
    const t = setTimeout(() => {
      if (before === undefined && credit) setBefore(credit.topup ?? null);
      setPolls((n) => n + 1);
      void refresh();
    }, POLL_MS);
    return () => clearTimeout(t);
  }, [phase, landed, polls, before, credit, refresh]);
  const state = phase === "cancel" ? "cancel" : landed ? "landed" : waiting ? "waiting" : phase;
  if (!state) return null;
  const text = state === "cancel" ? "Payment cancelled. Nothing was charged."
    : state === "landed" ? `Your top-up is in. Top-up balance: ${aud(credit?.topup?.balance ?? 0)}.`
    : state === "waiting" ? "Payment received. Stripe has not confirmed it yet; your credit is added as soon as it does."
    : "Payment received; your credit is added once Stripe confirms.";
  return createPortal(
    <div role="status" data-testid="topup-return"
      className="fixed inset-x-3 top-3 z-[130] mx-auto flex max-w-md items-start gap-2 rounded-xl border border-emerald-200 bg-white/95 px-3 py-2.5 text-xs text-slate-700 shadow-lg backdrop-blur sm:top-4">
      {state === "cancel" ? <X size={15} className="mt-0.5 shrink-0 text-slate-400" aria-hidden /> : <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-emerald-600" aria-hidden />}
      <p className="flex-1 leading-relaxed">{text}</p>
      <button type="button" onClick={() => setPhase(null)} aria-label="Close" className="grid size-6 shrink-0 place-items-center rounded-md text-slate-400 hover:bg-slate-100"><X size={13} /></button>
    </div>,
    document.body,
  );
}

/** Add one of the person's own keys (an OpenAI-compatible API: base URL, model, key). It goes to the platform through
 *  this site's server and is never shown again; `onAdded` gets their keys after, the new one among them. */
export function AddKeyDialog({ token, known, onClose, onAdded }: {
  token: () => string | null; known: OwnEndpoint[]; onClose: () => void; onAdded: (endpoints: OwnEndpoint[], added: OwnEndpoint | null) => void;
}) {
  const [preset, setPreset] = useState<string>(KEY_PRESETS[0].key);
  const p = KEY_PRESETS.find((x) => x.key === preset) ?? KEY_PRESETS[0];
  const [name, setName] = useState("");
  const [base, setBase] = useState<string>(p.base);
  const [model, setModel] = useState<string>(p.model);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const first = useRef<HTMLSelectElement>(null);
  useEffect(() => { first.current?.focus(); }, []);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  const choose = (k: string) => {
    const q = KEY_PRESETS.find((x) => x.key === k) ?? KEY_PRESETS[0];
    setPreset(k); setBase(q.base); setModel(q.model);
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const t = token();
    if (!t) { setError("Sign in to add a key."); return; }
    setBusy(true); setError(null);
    try {
      const before = new Set(known.map((x) => x.id));
      const r = await fetch("/api/ai-credit", {
        method: "POST", headers: { "content-type": "application/json", Authorization: `Bearer ${t}` },
        body: JSON.stringify({ name: name.trim() || `My ${p.label}`, base_url: base.trim(), model: model.trim(), api_key: key.trim() }),
      });
      const d = (await r.json().catch(() => null)) as { endpoints?: OwnEndpoint[]; error?: string } | null;
      if (!r.ok || !d?.endpoints) { setError(d?.error ?? "That did not work. Try again."); return; }
      const added = d.endpoints.find((x) => !before.has(x.id)) ?? null;
      onAdded(d.endpoints, added);
    } catch {
      setError("The site did not answer. Try again.");
    } finally {
      setBusy(false);
    }
  };
  const field = "mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-slate-800 outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-100";
  return createPortal(
    <div className="fixed inset-0 z-[120] grid place-items-center bg-slate-950/30 p-4" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <form role="dialog" aria-modal="true" aria-labelledby="addkey-title" onSubmit={submit} data-testid="add-key-dialog"
        className="w-full max-w-md rounded-2xl bg-white p-4 shadow-2xl ring-1 ring-slate-900/10">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="addkey-title" className="text-base font-semibold text-slate-900">Add your own API key</h2>
            <p className="mt-0.5 text-xs leading-relaxed text-slate-500">
              Any OpenAI-compatible API. The key is kept encrypted on the platform and works in every app (the map, MineTrace,
              CoreFlagging, GeoThought). It is never shown again, and chats on it do not count against your AI credit.
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="grid size-7 shrink-0 place-items-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600"><X size={15} /></button>
        </div>
        <div className="mt-3 grid gap-2.5 text-xs font-medium text-slate-600">
          <label>Provider
            <select ref={first} value={preset} onChange={(e) => choose(e.target.value)} className={field}>
              {KEY_PRESETS.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
            </select>
          </label>
          <label>Name <input value={name} onChange={(e) => setName(e.target.value)} placeholder={`My ${p.label}`} className={field} maxLength={80} /></label>
          <label>Base URL <input value={base} onChange={(e) => setBase(e.target.value)} required className={field} inputMode="url" /></label>
          <label>Model <input value={model} onChange={(e) => setModel(e.target.value)} required className={field} /></label>
          <label>API key <input value={key} onChange={(e) => setKey(e.target.value)} type="password" autoComplete="off" placeholder={p.hint} className={field} /></label>
        </div>
        {error && <p role="alert" className="mt-2 text-xs text-rose-600">{error}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-lg px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-100">Cancel</button>
          <button type="submit" disabled={busy || !base.trim() || !model.trim()} className="rounded-lg bg-slate-900 px-3 py-1.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50">
            {busy ? "Adding…" : "Add and use it"}
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
