// The account page "AI credit & keys" (/account/ai, PascalSun/Groundwork#1219): the person's AI credit this month, their
// top-ups (buy one, and the history), their own model keys (the platform's one key store, the same as GeoThought's
// Model settings: add, edit, delete, test) and the model the chat starts on. The words and the calls; the page is
// components/account/AiAccountPage.tsx. Keys never reach a page: only their last four characters.
// The same file in the hub, MineTrace, CoreFlagging and GeoThought: change all four.

import { aud, freeCredit, type AICredit, type OwnEndpoint } from "@/lib/ai/credit";

export const ACCOUNT_AI = "/account/ai";
export type AccountAiSection = "credit" | "topup" | "history" | "keys" | "model";
export const accountAiHref = (s?: AccountAiSection) => (s ? `${ACCOUNT_AI}#${s}` : ACCOUNT_AI);

/** One of the person's own top-ups, as GET /api/ai-credit/topups/ lists them (A$). */
export type TopUpRow = {
  id: string; created: string; paid_at: string | null;
  state: "pending" | "paid" | "failed" | "expired" | "partly_refunded" | "refunded";
  amount: number; paid: number; gst: number; credit: number; used: number; left: number; refunded: number;
};

const STATES: Record<TopUpRow["state"], string> = {
  pending: "Pending", paid: "Paid", failed: "Failed", expired: "Not paid", partly_refunded: "Partly refunded", refunded: "Refunded",
};
export const stateLabel = (s: string) => STATES[s as TopUpRow["state"]] ?? s;

const day = (iso: string) => new Date(iso).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: "Australia/Perth" });
export const dateLabel = (iso: string | null | undefined) => (iso ? day(iso) : "");

/** In A$ at the platform's rate when it gives one (what the callout shows), else plainly US$. */
export function money(usd: number, c: AICredit | null | undefined): string {
  const r = c?.topup?.aud_per_usd;
  return r ? aud(usd * r) : `US$${usd.toFixed(2)}`;
}

/** The "Credit this month" figures. No limit (staff): "No limit", and the rest still shows. */
export function creditSummary(c: AICredit | null | undefined): {
  free: string; used: string; left: string | null; renews: string; balance: string; unlimited: boolean; past: boolean;
} | null {
  if (!c) return null;
  const unlimited = c.unlimited || c.credit == null;
  return {
    unlimited,
    free: unlimited ? "No limit" : freeCredit(c.credit, c.topup),
    used: money(c.spent ?? 0, c),
    left: unlimited ? null : money(c.remaining ?? Math.max(0, (c.credit ?? 0) - c.spent), c),
    renews: dateLabel(c.resets),
    balance: aud(c.topup?.balance ?? 0),
    past: !unlimited && !!c.over,
  };
}

const APP_NAMES: Record<string, string> = {
  hub: "Map assistant", chat: "Assistant", minetrace: "MineTrace", coretrace: "CoreFlagging", coreflagging: "CoreFlagging",
  geothought: "GeoThought", agenticgeo: "AgenticGeo", qgis: "QGIS",
};

/** Spending this month by app, the most first, in the page's money. */
export function spendRows(c: AICredit | null | undefined): { app: string; amount: string }[] {
  return Object.entries(c?.by_app ?? {}).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1])
    .map(([k, v]) => ({ app: APP_NAMES[k] ?? k, amount: money(v, c) }));
}

const PROVIDERS: [RegExp, string][] = [[/(^|\.)openrouter\.ai$/, "OpenRouter"], [/(^|\.)openai\.com$/, "OpenAI"], [/(^|\.)anthropic\.com$/, "Anthropic"]];

/** "OpenRouter", "OpenAI", "Anthropic", or the host (a server of their own). */
export function providerOf(host: string): string {
  const h = host.toLowerCase();
  return PROVIDERS.find(([re]) => re.test(h))?.[1] ?? (h || "Your own server");
}

/** The key's last four characters as the platform gives them ("…9876"), or a word when there is none. */
export const keyHint = (k: string) => (!k ? "no key" : k === "set" ? "key set" : k);

export type KeyDraft = { name: string; base_url: string; model: string; api_key: string };

/** What is wrong with a key being added or edited, or null. Adding wants a key; editing keeps the old one if left empty. */
export function keyProblem(d: KeyDraft, editing: boolean): string | null {
  if (!d.name.trim()) return "Give it a name.";
  if (!d.model.trim()) return "Name the model.";
  let u: URL;
  try { u = new URL(d.base_url.trim()); } catch { return "The base URL is not a web address."; }
  if (u.protocol !== "https:") return "The base URL must start with https://";
  if (!editing && !d.api_key.trim() && /openrouter|openai|anthropic/.test(u.hostname)) return "Paste the API key.";
  return null;
}

/** The body to send: a key left empty while editing is left out, so the one saved stays. */
export function keyBody(d: KeyDraft, editing: boolean): Record<string, string> {
  const b: Record<string, string> = { name: d.name.trim(), base_url: d.base_url.trim(), model: d.model.trim() };
  if (!editing || d.api_key.trim()) b.api_key = d.api_key.trim();
  return b;
}

// ── calls, through this site's server (the person's bearer) ─────────────────────────────────────────────────────

type Fetch = typeof fetch;
const auth = (token: string, init: RequestInit = {}): RequestInit => ({
  ...init, cache: "no-store", headers: { ...(init.body ? { "content-type": "application/json" } : {}), Authorization: `Bearer ${token}` },
});
async function said(r: Response, fallback: string): Promise<string> {
  const d = (await r.json().catch(() => null)) as { error?: string; message?: string } | null;
  return d?.message ?? d?.error ?? fallback;
}

/** Their credit and their own keys (GET /api/ai-credit). */
export async function loadMine(token: string, f: Fetch = fetch): Promise<{ credit: AICredit | null; endpoints: OwnEndpoint[] } | null> {
  try {
    const r = await f("/api/ai-credit", auth(token));
    return r.ok ? await r.json() : null;
  } catch { return null; }
}

/** Their top-ups. */
export async function loadTopUps(token: string, f: Fetch = fetch): Promise<TopUpRow[] | null> {
  try {
    const r = await f("/api/ai-credit/topups", auth(token));
    if (!r.ok) return null;
    const d = (await r.json()) as { topups?: TopUpRow[] };
    return Array.isArray(d?.topups) ? d.topups : [];
  } catch { return null; }
}

export type KeysResult = { endpoints: OwnEndpoint[] } | { error: string };

/** Add, edit or delete one of their keys; the answer is their keys after. */
export async function saveKey(o: { token: string; id?: string; draft?: KeyDraft; remove?: boolean; fetcher?: Fetch }): Promise<KeysResult> {
  const f = o.fetcher ?? fetch;
  try {
    const r = o.remove ? await f(`/api/ai-credit/keys?id=${encodeURIComponent(o.id ?? "")}`, auth(o.token, { method: "DELETE" }))
      : o.id ? await f("/api/ai-credit/keys", auth(o.token, { method: "PATCH", body: JSON.stringify({ id: o.id, ...keyBody(o.draft!, true) }) }))
      : await f("/api/ai-credit", auth(o.token, { method: "POST", body: JSON.stringify(keyBody(o.draft!, false)) }));
    if (!r.ok) return { error: await said(r, "That did not work. Try again.") };
    const d = (await r.json()) as { endpoints?: OwnEndpoint[] };
    return { endpoints: d.endpoints ?? [] };
  } catch { return { error: "The site did not answer. Try again." }; }
}

/** One short call on a saved key: {ok} or what went wrong. */
export async function testKey(o: { token: string; id: string; fetcher?: Fetch }): Promise<{ ok: boolean; text: string }> {
  try {
    const r = await (o.fetcher ?? fetch)("/api/ai-credit/keys", auth(o.token, { method: "POST", body: JSON.stringify({ id: o.id }) }));
    const d = (await r.json().catch(() => null)) as { ok?: boolean; error?: string; reply?: string; seconds?: number } | null;
    if (r.ok && d?.ok) return { ok: true, text: `It answered${typeof d.seconds === "number" ? ` in ${d.seconds.toFixed(1)} s` : ""}.` };
    return { ok: false, text: d?.error ? `It did not answer: ${d.error}` : "It did not answer." };
  } catch { return { ok: false, text: "The site did not answer. Try again." }; }
}

/** Keep only the person's own endpoints from the platform's model settings (never a house one). */
export function onlyMine<T extends { mine?: boolean }>(list: T[] | undefined | null): T[] {
  return (list ?? []).filter((e) => e?.mine === true);
}

// ── the model the chat starts on (the same key as the chat's ModelPicker) ───────────────────────────────────────

export const CHAT_PICK_KEY = "chat.llm.v2";

export function readStartModel(): string | null {
  try { return localStorage.getItem(CHAT_PICK_KEY); } catch { return null; }
}

export function writeStartModel(id: string): boolean {
  try { localStorage.setItem(CHAT_PICK_KEY, id); return true; } catch { return false; }
}
