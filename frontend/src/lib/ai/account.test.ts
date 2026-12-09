import { afterEach, describe, expect, test } from "bun:test";
import {
  accountAiHref, creditSummary, dateLabel, keyBody, keyHint, keyProblem, loadMine, loadTopUps, money, onlyMine, providerOf,
  readStartModel, saveKey, spendRows, stateLabel, testKey, writeStartModel, CHAT_PICK_KEY,
} from "./account";
import type { AICredit, TopUpInfo } from "./credit";

// The account page "AI credit & keys" (#1219): its words and its calls (the same file in all four apps).

const topup = (o: Partial<TopUpInfo> = {}): TopUpInfo => ({ on: true, currency: "AUD", balance: 0, paid: 0, packs: [10, 25, 50], min: 5, max: 500, fee: 1.4, aud_per_usd: 1.55, ...o });
const credit = (o: Partial<AICredit> = {}): AICredit => ({
  period: "2026-12", resets: "2026-12-31T16:00:00+00:00", unlimited: false, credit: 2, spent: 0.8, by_app: { hub: 0.5, minetrace: 0.3, geothought: 0 },
  reserved: 0, remaining: 1.2, low: false, over: false, allowed: true, why: null, message: null,
  house_key: { ok: true, reason: null, until: null, source: null }, topup: topup(), ...o,
});
type Call = { url: string; init?: RequestInit };
const fake = (answer: (url: string, init?: RequestInit) => Response | Promise<Response>) => {
  const calls: Call[] = [];
  const f = (async (url: string | URL | Request, init?: RequestInit) => { calls.push({ url: String(url), init }); return answer(String(url), init); }) as unknown as typeof fetch;
  return { f, calls };
};
const down = fake(() => { throw new Error("offline"); });
const ID = "0b6f7e0a-1c2d-4e5f-8a9b-0c1d2e3f4a5b";
const draft = { name: " Work ", base_url: " https://openrouter.ai/api/v1 ", model: " x/y ", api_key: " sk-or-1234 " };

describe("the page's figures", () => {
  test("credit this month in A$, and No limit for staff with the balance still shown", () => {
    expect(creditSummary(credit())).toEqual({ unlimited: false, free: "A$3.10", used: "A$1.24", left: "A$1.86", renews: "1 Jan 2027", balance: "A$0.00", past: false });
    const staff = creditSummary(credit({ unlimited: true, credit: null, remaining: null, topup: topup({ balance: 17.85 }) }));
    expect([staff?.free, staff?.left, staff?.balance, staff?.unlimited]).toEqual(["No limit", null, "A$17.85", true]);
    expect(creditSummary(credit({ over: true, remaining: null, spent: 2.5, topup: null }))?.left).toBe("US$0.00");
    expect(creditSummary(null)).toBeNull();
    expect(money(1, null)).toBe("US$1.00");
  });
  test("spending by app, the most first, nothing for an app that spent nothing", () => {
    expect(spendRows(credit())).toEqual([{ app: "Map assistant", amount: "A$0.78" }, { app: "MineTrace", amount: "A$0.47" }]);
    expect(spendRows(credit({ by_app: { qgis2: 1 } }))).toEqual([{ app: "qgis2", amount: "A$1.55" }]);
    expect(spendRows(null)).toEqual([]);
  });
  test("words", () => {
    expect([stateLabel("paid"), stateLabel("partly_refunded"), stateLabel("expired"), stateLabel("odd")]).toEqual(["Paid", "Partly refunded", "Not paid", "odd"]);
    expect(dateLabel("2026-12-09T04:00:00Z")).toBe("9 Dec 2026");
    expect(dateLabel(null)).toBe("");
    expect([providerOf("openrouter.ai"), providerOf("api.openai.com"), providerOf("api.anthropic.com"), providerOf("gpu.example.org"), providerOf("")])
      .toEqual(["OpenRouter", "OpenAI", "Anthropic", "gpu.example.org", "Your own server"]);
    expect([keyHint("…9876"), keyHint("set"), keyHint("")]).toEqual(["…9876", "key set", "no key"]);
    expect([accountAiHref(), accountAiHref("keys")]).toEqual(["/account/ai", "/account/ai#keys"]);
    expect(onlyMine([{ id: 1, mine: true }, { id: 2, mine: false }, { id: 3 }])).toEqual([{ id: 1, mine: true }]);
    expect(onlyMine(null)).toEqual([]);
  });
});

describe("a key being added or edited", () => {
  test("what is wrong with it", () => {
    expect(keyProblem({ ...draft, name: " " }, false)).toBe("Give it a name.");
    expect(keyProblem({ ...draft, model: "" }, false)).toBe("Name the model.");
    expect(keyProblem({ ...draft, base_url: "nope" }, false)).toBe("The base URL is not a web address.");
    expect(keyProblem({ ...draft, base_url: "http://gpu.example.org/v1" }, false)).toBe("The base URL must start with https://");
    expect(keyProblem({ ...draft, api_key: "" }, false)).toBe("Paste the API key.");
    expect(keyProblem({ ...draft, api_key: "" }, true)).toBeNull();              // editing: the saved key stays
    expect(keyProblem({ ...draft, base_url: "https://gpu.example.org/v1", api_key: "" }, false)).toBeNull();   // a server of one's own may need none
  });
  test("what is sent: trimmed; a key left empty while editing is left out", () => {
    expect(keyBody(draft, false)).toEqual({ name: "Work", base_url: "https://openrouter.ai/api/v1", model: "x/y", api_key: "sk-or-1234" });
    expect(keyBody({ ...draft, api_key: "" }, true)).toEqual({ name: "Work", base_url: "https://openrouter.ai/api/v1", model: "x/y" });
    expect(keyBody({ ...draft, api_key: "" }, false).api_key).toBe("");
  });
});

describe("calls", () => {
  test("the account and the top-ups, with the bearer", async () => {
    const ok = fake((u) => Response.json(u.endsWith("topups") ? { topups: [{ id: "t" }] } : { credit: credit(), endpoints: [] }));
    expect((await loadMine("tok", ok.f))?.credit?.credit).toBe(2);
    expect(await loadTopUps("tok", ok.f)).toEqual([{ id: "t" }] as never);
    expect(ok.calls.map((c) => c.url)).toEqual(["/api/ai-credit", "/api/ai-credit/topups"]);
    expect((ok.calls[0].init?.headers as Record<string, string>).Authorization).toBe("Bearer tok");
    const odd = fake(() => Response.json({}));
    expect(await loadTopUps("t", odd.f)).toEqual([]);
    const no = fake(() => new Response("", { status: 500 }));
    expect(await loadMine("t", no.f)).toBeNull();
    expect(await loadTopUps("t", no.f)).toBeNull();
    expect(await loadMine("t", down.f)).toBeNull();
    expect(await loadTopUps("t", down.f)).toBeNull();
  });
  test("add, edit and delete a key", async () => {
    const ok = fake(() => Response.json({ endpoints: [{ id: ID, name: "Work" }] }));
    expect(await saveKey({ token: "t", draft, fetcher: ok.f })).toEqual({ endpoints: [{ id: ID, name: "Work" }] } as never);
    expect(await saveKey({ token: "t", id: ID, draft: { ...draft, api_key: "" }, fetcher: ok.f })).toHaveProperty("endpoints");
    expect(await saveKey({ token: "t", id: ID, remove: true, fetcher: ok.f })).toHaveProperty("endpoints");
    expect(ok.calls.map((c) => [c.url, c.init?.method])).toEqual([
      ["/api/ai-credit", "POST"], ["/api/ai-credit/keys", "PATCH"], [`/api/ai-credit/keys?id=${ID}`, "DELETE"],
    ]);
    expect(JSON.parse(String(ok.calls[1].init?.body))).toEqual({ id: ID, name: "Work", base_url: "https://openrouter.ai/api/v1", model: "x/y" });
    const empty = fake(() => Response.json({}));
    expect(await saveKey({ token: "t", draft, fetcher: empty.f })).toEqual({ endpoints: [] });
    const no = fake(() => Response.json({ error: "base URL: not a public address" }, { status: 400 }));
    expect(await saveKey({ token: "t", draft, fetcher: no.f })).toEqual({ error: "base URL: not a public address" });
    const bare = fake(() => new Response("x", { status: 502 }));
    expect(await saveKey({ token: "t", draft, fetcher: bare.f })).toEqual({ error: "That did not work. Try again." });
    expect(await saveKey({ token: "t", draft, fetcher: down.f })).toEqual({ error: "The site did not answer. Try again." });
  });
  test("test a key", async () => {
    expect(await testKey({ token: "t", id: ID, fetcher: fake(() => Response.json({ ok: true, seconds: 1.234 })).f })).toEqual({ ok: true, text: "It answered in 1.2 s." });
    expect(await testKey({ token: "t", id: ID, fetcher: fake(() => Response.json({ ok: true })).f })).toEqual({ ok: true, text: "It answered." });
    expect(await testKey({ token: "t", id: ID, fetcher: fake(() => Response.json({ ok: false, error: "401 bad key" })).f })).toEqual({ ok: false, text: "It did not answer: 401 bad key" });
    expect(await testKey({ token: "t", id: ID, fetcher: fake(() => new Response("x", { status: 404 })).f })).toEqual({ ok: false, text: "It did not answer." });
    expect(await testKey({ token: "t", id: ID, fetcher: down.f })).toEqual({ ok: false, text: "The site did not answer. Try again." });
  });
});

describe("the model the chat starts on", () => {
  const store = new Map<string, string>();
  const g = globalThis as unknown as { localStorage?: unknown };
  afterEach(() => { delete g.localStorage; store.clear(); });
  test("kept under the chat's own key", () => {
    g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } };
    expect(readStartModel()).toBeNull();
    expect(writeStartModel("local")).toBe(true);
    expect(store.get(CHAT_PICK_KEY)).toBe("local");
    expect(readStartModel()).toBe("local");
  });
  test("storage blocked: nothing kept, nothing breaks", () => {
    g.localStorage = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
    expect(readStartModel()).toBeNull();
    expect(writeStartModel("cloud")).toBe(false);
  });
});
