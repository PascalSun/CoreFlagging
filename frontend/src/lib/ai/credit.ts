// A person's AI credit, and their own model keys, for the chat (PascalSun/Groundwork#1215). The same file in the hub
// (Groundwork), MineTrace and CoreFlagging: change all three.
//
// The cloud model runs on one OpenRouter key the platform pays for. Each person has a monthly credit on it, every app
// together (the platform's /api/ai-credit/, from GeoThought#99). Before a turn on that key the chat route asks the
// platform whether the person may use it now; if not (over their credit, or the key itself is out of money) the turn
// is not sent, and the chat offers two ways on: their own key (a platform LLMEndpoint they own, the same keys they
// add in GeoThought's Model settings) or the local model (our GPUs). Each turn is logged with what it cost and which
// key it ran on ("house", "own" or "local"); only house turns count against the credit.
//
// Past the credit a person may also top up (#1219): pay on Stripe's hosted Checkout page for credit that never expires;
// the free credit is spent first each month, then the top-up balance. The platform says whether top-ups are offered
// (`topup.on`: Stripe is set up, and the person has a limit at all) and what is left. The page only sends them to
// Stripe and, back from it, shows a notice and reads the credit again: only Stripe's webhook adds credit.
//
// Keys never reach a page: the chat route fetches an endpoint's key from the platform with the service token and the
// person's own bearer (POST /api/ai-credit/endpoint/), and calls the endpoint itself.

export type HouseKey = { ok: boolean; reason: string | null; until: string | null; source: string | null };
/** The person's top-ups (#1219), in Australian dollars: offered at all (`on`), what is left, what they paid. */
export type TopUpInfo = {
  on: boolean; currency: "AUD"; balance: number; paid: number; refunded?: number; packs: number[]; min: number; max: number;
  fee: number; aud_per_usd?: number;
  /** past the free credit this month, and going on on their top-up */
  using?: boolean;
};
export type AICredit = {
  period: string; resets: string; unlimited: boolean; credit: number | null; spent: number; by_app: Record<string, number>;
  reserved: number; remaining: number | null; low: boolean; over: boolean;
  /** may they use the platform's key now; if not, why */
  allowed: boolean; why: "credit" | "house_key" | null; message: string | null; house_key: HouseKey;
  /** top-ups (#1219); an older platform does not say */
  topup?: TopUpInfo | null;
};
/** One of the person's own model endpoints, as a page sees it: never its key. */
export type OwnEndpoint = { id: string; name: string; model: string; host: string; key: string; base_url?: string };
/** What a chat route answers (HTTP 402) instead of a turn it would not send on the platform's key. */
export type CreditBlock = {
  error: "ai_credit"; why: "credit" | "house_key"; message: string;
  credit: number | null; spent: number | null; remaining: number | null; resets: string | null;
  topup?: TopUpInfo | null;
};
/** The key a turn ran on: the platform's OpenRouter key, the person's own, or our GPUs. */
export type KeyKind = "house" | "own" | "local";
/** Endpoint credentials, server-side only. */
export type EndpointCreds = { id: string; name: string; base_url: string; model: string; api_key: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const OWN = "own:";

/** The endpoint id a picked `llm` names ("own:<uuid>"), or null. */
export function ownId(llm: unknown): string | null {
  if (typeof llm !== "string" || !llm.startsWith(OWN)) return null;
  const id = llm.slice(OWN.length);
  return UUID.test(id) ? id.toLowerCase() : null;
}

// ── before a turn ────────────────────────────────────────────────────────────────────────────────────────────────

/** The person's credit as the platform says it, or null when it does not answer (no news: the turn goes ahead, and
 *  is logged with its cost as usual). */
export async function fetchCredit(platform: string, token: string, fetcher: typeof fetch = fetch): Promise<AICredit | null> {
  try {
    const r = await fetcher(`${platform}/api/ai-credit/`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store", signal: AbortSignal.timeout(5000) });
    if (!r.ok) return null;
    const c = (await r.json()) as AICredit;
    return c && typeof c === "object" && typeof c.allowed === "boolean" ? c : null;
  } catch {
    return null;
  }
}

/** What to answer instead of a turn on the platform's key, or null when it may go ahead. */
export function blockOf(c: AICredit | null): CreditBlock | null {
  if (!c || c.allowed) return null;
  const why = c.why === "credit" ? "credit" : "house_key";
  return { error: "ai_credit", why, message: c.message || defaultMessage(why, c.credit),
           credit: c.credit, spent: c.spent ?? null, remaining: c.remaining, resets: c.resets ?? null, topup: c.topup ?? null };
}

function defaultMessage(why: CreditBlock["why"], credit: number | null): string {
  return why === "house_key"
    ? "The platform's own model key is out of credit for now."
    : `You have used your ${credit != null ? dollars(credit) : ""} AI credit this month.`.replace("  ", " ");
}

/** The answer a chat route gives for a turn it will not send. */
export function blockedResponse(b: CreditBlock): Response {
  return Response.json(b, { status: 402, headers: { "Cache-Control": "private, no-store" } });
}

/** One of the person's own endpoints, with its key, from the platform (service token + their bearer); null when it is
 *  not theirs, the platform does not answer, or this server has no service token. */
export async function fetchOwnEndpoint(o: {
  platform: string; serviceToken: string | undefined; token: string; id: string; fetcher?: typeof fetch;
}): Promise<EndpointCreds | null> {
  const { platform, serviceToken, token, id, fetcher = fetch } = o;
  if (!serviceToken) return null;
  try {
    const r = await fetcher(`${platform}/api/ai-credit/endpoint/`, {
      method: "POST", cache: "no-store", signal: AbortSignal.timeout(5000),
      headers: { "content-type": "application/json", Authorization: `Token ${serviceToken}` },
      body: JSON.stringify({ token, id }),
    });
    if (!r.ok) return null;
    const e = (await r.json()) as EndpointCreds;
    return e?.base_url && e?.model ? e : null;
  } catch {
    return null;
  }
}

/** Before a turn: the person's own endpoint when they picked one (with its key, from the platform), and, for a turn
 *  on the platform's key (`house`), whether it may go ahead. `stop` is the answer to give instead of the turn: 402 with
 *  the two ways on, or 404 when the endpoint picked is not (or no longer) theirs. */
export async function beforeTurn(o: {
  platform: string; serviceToken: string | undefined; token: string; llm: unknown; house: (llm: unknown) => boolean; fetcher?: typeof fetch;
}): Promise<{ own: EndpointCreds | null; stop: Response | null }> {
  const id = ownId(o.llm);
  if (id) {
    const own = await fetchOwnEndpoint({ platform: o.platform, serviceToken: o.serviceToken, token: o.token, id, fetcher: o.fetcher });
    return own ? { own, stop: null }
      : { own: null, stop: Response.json({ error: "own_key", message: "That key is not in your model settings any more. Pick another model." }, { status: 404 }) };
  }
  if (!o.house(o.llm)) return { own: null, stop: null };
  const block = blockOf(await fetchCredit(o.platform, o.token, o.fetcher));
  return { own: null, stop: block ? blockedResponse(block) : null };
}

// ── after a turn ─────────────────────────────────────────────────────────────────────────────────────────────────

type StepLike = { providerMetadata?: Record<string, unknown> | undefined };

/** What a turn cost on OpenRouter (US dollars): the sum of each step's usage.cost (asked for with usage: {include:
 *  true}). Null when no step said (a local model, the person's own endpoint, or an older answer). */
export function turnCost(steps: readonly StepLike[] | undefined | null, last?: StepLike | null): number | null {
  const all = steps?.length ? steps : last ? [last] : [];
  let sum = 0, said = false;
  for (const s of all) {
    const c = ((s?.providerMetadata?.openrouter as { usage?: { cost?: unknown } } | undefined)?.usage?.cost);
    if (typeof c === "number" && Number.isFinite(c) && c >= 0) { sum += c; said = true; }
  }
  return said ? Math.round(sum * 1e6) / 1e6 : null;
}

// OpenRouter answers 402 when the key is out of money ("Insufficient credits", "requires more credits", a key's limit,
// "would exceed your available credits given your current in-flight requests … or add credits")
const CREDIT_ERROR = /\(402\)|\b402\b|out of credit|insufficient (?:credit|fund|balance)|more credits|available credits|add credits|credit limit|key limit|payment required/i;

/** A provider's refusal for want of money. */
export const isCreditError = (msg: string) => CREDIT_ERROR.test(msg);

/** The error text the chat stream carries to the page: the platform's key out of money (the page offers the two ways
 *  on), the person's own key refused, the provider unavailable, or anything else. */
export function streamErrorText(error: unknown, key: KeyKind): string {
  const msg = error instanceof Error ? error.message : typeof error === "string" ? error : (() => { try { return JSON.stringify(error); } catch { return String(error); } })();
  if (key === "house" && isCreditError(msg)) return "ai_credit:house_key";
  if (key === "own") return `own_key:${msg.replace(/\s+/g, " ").slice(0, 160)}`;
  return /rate.?limit|quota|credit|402|429|503|unavailable|overloaded|timeout|fetch failed|econn|api key|unauthor/i.test(msg) ? "provider_unavailable" : "error";
}

// ── on the page ──────────────────────────────────────────────────────────────────────────────────────────────────

/** What a failed turn's error says about the credit: the platform's 402 answer (its JSON is the error's message), or
 *  the stream's "ai_credit:house_key". Null for any other error. */
export function creditErrorOf(message: string | undefined | null): Pick<CreditBlock, "why" | "message" | "credit" | "resets"> | null {
  if (!message) return null;
  if (message.startsWith("ai_credit:")) {
    const why = message.slice("ai_credit:".length) === "credit" ? "credit" : "house_key";
    return { why, message: defaultMessage(why, null), credit: null, resets: null };
  }
  if (!message.includes("\"ai_credit\"")) return null;
  try {
    const b = JSON.parse(message) as Partial<CreditBlock>;
    if (b?.error !== "ai_credit") return null;
    const why = b.why === "credit" ? "credit" : "house_key";
    return { why, message: b.message || defaultMessage(why, b.credit ?? null), credit: b.credit ?? null, resets: b.resets ?? null };
  } catch {
    return null;
  }
}

/** "$1.58"; a few tenths of a cent: "under $0.01". */
export const dollars = (n: number) => (n > 0 && n < 0.005 ? "under $0.01" : `$${n.toFixed(2)}`);

/** "$1.20 of $2.00 left this month"; null for no limit (staff) or no credit known. */
export function creditLeft(c: AICredit | null | undefined): string | null {
  if (!c || c.unlimited || c.credit == null) return null;
  return `${dollars(c.remaining ?? Math.max(0, c.credit - c.spent))} of ${dollars(c.credit)} left this month`;
}

const APP_NAMES: Record<string, string> = {
  hub: "Map", chat: "Assistant", minetrace: "MineTrace", coretrace: "CoreFlagging", coreflagging: "CoreFlagging",
  geothought: "GeoThought", agenticgeo: "AgenticGeo", qgis: "QGIS",
};

/** What the platform's key spent for the person this month, app by app: "MineTrace $0.30 · GeoThought $0.10". */
export function spendByApp(c: AICredit | null | undefined): string | null {
  const rows = Object.entries(c?.by_app ?? {}).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  if (!rows.length) return null;
  return rows.map(([k, v]) => `${APP_NAMES[k] ?? k} ${dollars(v)}`).join(" · ");
}

/** The person's own endpoints from the platform's model settings (GeoThought's Model): theirs only, never a key. */
export function ownEndpoints(state: unknown): OwnEndpoint[] {
  const list = (state as { endpoints?: unknown } | null)?.endpoints;
  if (!Array.isArray(list)) return [];
  return list.filter((e) => e && typeof e === "object" && (e as { mine?: unknown }).mine === true).map((e) => {
    const x = e as { id: string; name: string; model: string; base_url: string; key?: string };
    let host = "";
    try { host = new URL(x.base_url).host; } catch { /* not a URL */ }
    return { id: String(x.id), name: String(x.name), model: String(x.model), host, key: String(x.key ?? ""), base_url: String(x.base_url ?? "") };
  });
}

/** Ready-made endpoints for the add-a-key form (the same as GeoThought's Model settings). */
export const KEY_PRESETS = [
  { key: "openrouter", label: "OpenRouter", base: "https://openrouter.ai/api/v1", model: "google/gemini-3.5-flash-lite", hint: "sk-or-…" },
  { key: "openai", label: "OpenAI", base: "https://api.openai.com/v1", model: "gpt-4.1-mini", hint: "sk-…" },
  { key: "anthropic", label: "Anthropic", base: "https://api.anthropic.com/v1", model: "claude-haiku-5-5", hint: "sk-ant-…" },
  { key: "self", label: "Self-hosted", base: "https://", model: "qwen3:8b", hint: "if it needs one" },
] as const;

// ── top-ups (#1219) ──────────────────────────────────────────────────────────────────────────────────────────────

/** "A$9.09". */
export const aud = (n: number) => `A$${(Math.round(n * 100) / 100).toFixed(2)}`;

/** Whether to offer a top-up: the platform offers them, and the cloud model is stopped by the person's credit, not by
 *  our own key being out of money (topping up would not help then: only the local model or their own key would). */
export function topUpOffered(t: TopUpInfo | null | undefined, why: CreditBlock["why"] | null | undefined, houseOk = true): boolean {
  return !!t?.on && why !== "house_key" && houseOk;
}

/** Roughly what a payment gives as credit: the price less GST (Australian buyers) over the fee. */
export function creditFor(amount: number, fee: number, gst: boolean): number {
  return Math.floor(((gst ? amount / 1.1 : amount) / (fee || 1.4)) * 100) / 100;
}

/** An amount typed in ("12", "A$12.50", "12.5") as dollars, or what is wrong with it. */
export function parseAmount(raw: string, min: number, max: number): { ok: true; amount: number } | { ok: false; error: string } {
  const t = raw.trim().replace(/^a?\$/i, "").replace(/,/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return { ok: false, error: "Enter an amount in Australian dollars." };
  const n = Number(t);
  if (n < min) return { ok: false, error: `The smallest top-up is ${aud(min)}.` };
  if (n > max) return { ok: false, error: `The largest top-up is ${aud(max)}.` };
  return { ok: true, amount: n };
}

/** Back from Stripe: what the page's address says (?topup=success|cancel), or null. */
export function topUpReturn(search: string): "success" | "cancel" | null {
  const v = new URLSearchParams(search).get("topup");
  return v === "success" || v === "cancel" ? v : null;
}

/** The page's address without ?topup= (so a reload does not show the notice again). */
export function withoutTopUp(href: string): string {
  const u = new URL(href);
  u.searchParams.delete("topup");
  return u.toString();
}

/** The payment has landed: the platform counts more paid than before the person left for Stripe. */
export function topUpLanded(before: Pick<TopUpInfo, "paid"> | null | undefined, now: TopUpInfo | null | undefined): boolean {
  return !!now && now.paid > (before?.paid ?? 0) + 0.001;
}

/** Ask this site's server for a Stripe Checkout page for a top-up; the page then goes there. */
export async function startTopUp(o: { token: string; amount: number; returnTo: string; fetcher?: typeof fetch }): Promise<{ url: string } | { error: string }> {
  const { token, amount, returnTo, fetcher = fetch } = o;
  try {
    const r = await fetcher("/api/ai-credit/topup", {
      method: "POST", cache: "no-store",
      headers: { "content-type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ amount_aud: amount, return_to: returnTo }),
    });
    const d = (await r.json().catch(() => null)) as { url?: string; error?: string; message?: string } | null;
    if (r.ok && d?.url && /^https:\/\/checkout\.stripe\.com\//.test(d.url)) return { url: d.url };
    if (d?.error === "topups_off") return { error: "Top-ups are not available right now." };
    return { error: d?.message ?? "The payment page did not open. Try again in a minute." };
  } catch {
    return { error: "The site did not answer. Try again." };
  }
}

/** The menu's top-up line: "Top-up balance: A$8.31"; null when there is none. */
export function topUpLine(c: AICredit | null | undefined): string | null {
  const t = c?.topup;
  if (!t || !(t.balance > 0)) return null;
  return `Top-up balance: ${aud(t.balance)}${t.using ? ", in use" : ""}`;
}

// ── the callout's choices (#1219: "pick one of three") ───────────────────────────────────────────────────────────

/** The free credit in Australian dollars when the platform gives its rate (the same one the top-up balance is kept
 *  at), so the callout does not mix US and Australian dollars; else plainly in US dollars. */
export function freeCredit(usd: number | null | undefined, t?: TopUpInfo | null): string {
  if (usd == null) return "";
  return t?.aud_per_usd ? aud(usd * t.aud_per_usd) : `US$${usd.toFixed(2)}`;
}

export type ChoiceKey = "topup" | "local" | "own";
export type Choices = { title: string; lead: string; items: { key: ChoiceKey; line: string }[] };

const COUNT = ["", "", "two", "three"];

/** What the callout says, and the ways on in the order its buttons show them: top up (only when offered and our own
 *  key works), our GPUs (when the local model is offered now), the person's own key (always). */
export function creditChoices(o: { why: CreditBlock["why"]; credit?: number | null; resets?: string | null; topup?: TopUpInfo | null; local: boolean }): Choices {
  const house = o.why === "house_key";
  const items: Choices["items"] = [];
  if (!house && o.topup?.on) items.push({ key: "topup", line: `Top up: buy more credit for the cloud model (from ${aud(o.topup.min || 5)})` });
  if (o.local) items.push({ key: "local", line: "Use our GPUs: the local model, free and unlimited" });
  items.push({ key: "own", line: "Use your own key: your own model provider, billed to you" });
  const pick = items.length > 1 ? `pick one of ${COUNT[items.length]}:` : "use your own key.";
  if (house) {
    return { title: "Our cloud model is out of credit for now", items,
      lead: `It comes back once its credit is topped up; topping up your own credit would not help until then. To keep going, ${pick}` };
  }
  const free = freeCredit(o.credit, o.topup);
  const when = o.resets ? new Date(o.resets).toLocaleDateString("en-AU", { day: "numeric", month: "long", timeZone: "Australia/Perth" }) : "the 1st of next month";
  return { title: "You have used this month's free AI credit", items,
    lead: `${free ? `Your ${free} of free credit` : "It"} renews on ${when}. To keep going, ${pick}` };
}
