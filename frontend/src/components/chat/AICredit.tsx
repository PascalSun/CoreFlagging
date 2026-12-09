"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Cpu, KeyRound, Plus, X } from "lucide-react";
import { dollars, KEY_PRESETS, type CreditBlock, type OwnEndpoint } from "@/lib/ai/credit";
import type { ChatChoice } from "@/components/chat/ModelPicker";

// #1215: what the chat shows when a turn would run on the platform's model key and may not (the person's AI credit is
// used up this month, or the key itself is out of money): two ways on, the local model (our GPUs: free, never counted,
// never blocked) or their own key. And the form
// to add a key, which lands in the platform's one key store (the same keys as GeoThought's Model settings), so one key
// works in every app. The same file in the hub, MineTrace and CoreFlagging: change all three.

const month = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-AU", { day: "numeric", month: "long", timeZone: "Australia/Perth" }) : "the 1st of next month");

/** The note in place of an error: why the cloud model is not answering, and the two ways on. Picking one asks again. */
export function CreditChoice({ block, endpoints, local, onPick, onAddKey }: {
  block: Pick<CreditBlock, "why" | "credit" | "resets">;
  /** the person's own keys */
  endpoints: OwnEndpoint[];
  /** the local model, when it is offered now (else that way is not shown) */
  local?: { label: string; model: string } | null;
  onPick: (c: ChatChoice) => void;
  onAddKey: () => void;
}) {
  const house = block.why === "house_key";
  const title = house ? "Our cloud model is out of credit for now" : "You have used this month's AI credit";
  const text = house
    ? "The local model on our own GPUs is free and has no limit, or use your own API key. The cloud model comes back once its credit is topped up."
    : `Your ${block.credit != null ? dollars(block.credit) + " " : ""}on our cloud model is spent until ${month(block.resets)}. The local model on our own GPUs is free and has no limit, or use your own API key; neither counts against your credit.`;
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
        {local && (
          <button type="button" onClick={() => onPick("local")} className={`${btn} border-slate-900 bg-slate-900 text-white hover:bg-slate-800`}>
            <Cpu size={12} aria-hidden /> Use the local model, free <span className="font-normal text-white/70">· {local.model}</span>
          </button>
        )}
      </div>
    </div>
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
