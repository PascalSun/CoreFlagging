import { describe, expect, test } from "bun:test";
import {
  aud, beforeTurn, blockOf, creditChoices, creditErrorOf, creditFor, freeCredit, creditLeft, dollars, fetchCredit, fetchOwnEndpoint, isCreditError, ownEndpoints, ownId,
  parseAmount, spendByApp, startTopUp, streamErrorText, topUpLanded, topUpLine, topUpOffered, topUpReturn, turnCost, withoutTopUp,
  type AICredit, type TopUpInfo,
} from "./credit";

// #1215: the AI credit before a turn, the cost after it, and what the page says when the platform's key may not be used

const ID = "0b6f7e0a-1c2d-4e5f-8a9b-0c1d2e3f4a5b";
const credit = (over: Partial<AICredit> = {}): AICredit => ({
  period: "2026-12", resets: "2026-12-31T16:00:00+00:00", unlimited: false, credit: 2, spent: 0.8, by_app: { hub: 0.5, minetrace: 0.3 },
  reserved: 0, remaining: 1.2, low: false, over: false, allowed: true, why: null, message: null,
  house_key: { ok: true, reason: null, until: null, source: null }, ...over,
});
type Call = { url: string; init?: RequestInit };
const fake = (answer: (url: string, init?: RequestInit) => Response | Promise<Response>) => {
  const calls: Call[] = [];
  const f = (async (url: string | URL | Request, init?: RequestInit) => { calls.push({ url: String(url), init }); return answer(String(url), init); }) as unknown as typeof fetch;
  return { f, calls };
};
const P = "http://platform";

describe("which key a pick names", () => {
  test("own:<uuid> is one of the person's endpoints; anything else is not", () => {
    expect(ownId(`own:${ID}`)).toBe(ID);
    expect(ownId(`own:${ID.toUpperCase()}`)).toBe(ID);
    expect(ownId("own:nope")).toBeNull();
    expect(ownId("cloud")).toBeNull();
    expect(ownId(undefined)).toBeNull();
  });
});

describe("before a turn on the platform's key", () => {
  test("asks the platform with the person's bearer", async () => {
    const { f, calls } = fake(() => Response.json(credit()));
    expect((await fetchCredit(P, "tok", f))?.remaining).toBe(1.2);
    expect(calls[0].url).toBe("http://platform/api/ai-credit/");
    expect((calls[0].init?.headers as Record<string, string>).Authorization).toBe("Bearer tok");
  });

  test("a platform that does not answer, or answers nonsense, lets the turn go ahead", async () => {
    expect(await fetchCredit(P, "t", fake(() => new Response("x", { status: 500 })).f)).toBeNull();
    expect(await fetchCredit(P, "t", fake(() => Response.json({ hello: 1 })).f)).toBeNull();
    expect(await fetchCredit(P, "t", fake(() => { throw new Error("down"); }).f)).toBeNull();
    expect(blockOf(null)).toBeNull();
  });

  test("over the credit, or the key out of money: a block with why, and the platform's words", () => {
    expect(blockOf(credit())).toBeNull();
    const b = blockOf(credit({ allowed: false, why: "credit", over: true, remaining: 0, spent: 2, message: "You have used your $2.00" }))!;
    expect(b).toMatchObject({ error: "ai_credit", why: "credit", credit: 2, spent: 2, remaining: 0, message: "You have used your $2.00" });
    expect(blockOf(credit({ allowed: false, why: "house_key" }))!.message).toMatch(/out of credit/);
    expect(blockOf(credit({ allowed: false, why: "credit" }))!.message).toBe("You have used your $2.00 AI credit this month.");
  });

  test("beforeTurn: a cloud turn over the credit gets 402 with the block; local and allowed turns go ahead", async () => {
    const over = fake(() => Response.json(credit({ allowed: false, why: "credit", over: true })));
    const r = await beforeTurn({ platform: P, serviceToken: "svc", token: "t", llm: "cloud", house: (l) => l === "cloud", fetcher: over.f });
    expect(r.own).toBeNull();
    expect(r.stop?.status).toBe(402);
    expect(creditErrorOf(await r.stop!.text())?.why).toBe("credit");
    const local = await beforeTurn({ platform: P, serviceToken: "svc", token: "t", llm: "local", house: (l) => l === "cloud", fetcher: over.f });
    expect(local).toEqual({ own: null, stop: null });
    expect(over.calls.length).toBe(1);                          // local never asks
    const ok = await beforeTurn({ platform: P, serviceToken: "svc", token: "t", llm: "cloud", house: () => true, fetcher: fake(() => Response.json(credit())).f });
    expect(ok.stop).toBeNull();
  });

  test("the local model is free: never asked about, never blocked, over the credit or with our key out of money", async () => {
    const down = fake(() => Response.json(credit({ allowed: false, why: "house_key", over: true, house_key: { ok: false, reason: "402", until: null, source: "hub" } })));
    for (const llm of ["local", "code"]) {
      expect(await beforeTurn({ platform: P, serviceToken: "svc", token: "t", llm, house: (l) => l === "cloud", fetcher: down.f })).toEqual({ own: null, stop: null });
    }
    expect(down.calls.length).toBe(0);
    // and a local turn's error is never read as our key being out of money
    expect(streamErrorText(new Error("402 Insufficient credits"), "local")).toBe("provider_unavailable");
    // only the cloud turn is stopped
    expect((await beforeTurn({ platform: P, serviceToken: "svc", token: "t", llm: "cloud", house: (l) => l === "cloud", fetcher: down.f })).stop?.status).toBe(402);
  });

  test("beforeTurn: their own key is fetched with the service token, never checked against the credit", async () => {
    const { f, calls } = fake(() => Response.json({ id: ID, name: "Mine", base_url: "https://openrouter.ai/api/v1", model: "m", api_key: "sk" }));
    const r = await beforeTurn({ platform: P, serviceToken: "svc", token: "t", llm: `own:${ID}`, house: () => true, fetcher: f });
    expect(r.own?.api_key).toBe("sk");
    expect(r.stop).toBeNull();
    expect(calls.length).toBe(1);
    expect(calls[0].url).toBe("http://platform/api/ai-credit/endpoint/");
    expect((calls[0].init?.headers as Record<string, string>).Authorization).toBe("Token svc");
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ token: "t", id: ID });
    const gone = await beforeTurn({ platform: P, serviceToken: "svc", token: "t", llm: `own:${ID}`, house: () => true, fetcher: fake(() => new Response("", { status: 404 })).f });
    expect(gone.stop?.status).toBe(404);
  });

  test("fetchOwnEndpoint: no service token, a refusal, an odd answer or no answer: none", async () => {
    const ok = fake(() => Response.json({ base_url: "https://x/v1", model: "m" }));
    expect(await fetchOwnEndpoint({ platform: P, serviceToken: undefined, token: "t", id: ID, fetcher: ok.f })).toBeNull();
    expect(ok.calls.length).toBe(0);
    expect(await fetchOwnEndpoint({ platform: P, serviceToken: "s", token: "t", id: ID, fetcher: fake(() => Response.json({})).f })).toBeNull();
    expect(await fetchOwnEndpoint({ platform: P, serviceToken: "s", token: "t", id: ID, fetcher: fake(() => { throw new Error("x"); }).f })).toBeNull();
  });
});

describe("after a turn", () => {
  test("the cost is the sum of each step's OpenRouter usage.cost", () => {
    const step = (cost?: unknown) => ({ providerMetadata: cost === undefined ? {} : { openrouter: { usage: { cost } } } });
    expect(turnCost([step(0.0012), step(0.0008)])).toBe(0.002);
    expect(turnCost([step(), step(0.001)])).toBe(0.001);
    expect(turnCost([step(), step()])).toBeNull();               // a local model, or the person's own endpoint
    expect(turnCost([step(-1), step("x")])).toBeNull();
    expect(turnCost(undefined, step(0.003))).toBe(0.003);
    expect(turnCost(null)).toBeNull();
  });

  test("OpenRouter's refusal for credit on our key becomes the page's choice; on their own key, its own words", () => {
    expect(isCreditError("Insufficient credits. Add more using https://openrouter.ai/settings/credits")).toBe(true);
    expect(isCreditError("This request would exceed your available credits given your current in-flight requests. Retry after in-flight requests settle, or add credits.")).toBe(true);
    expect(isCreditError("This request requires more credits")).toBe(true);
    expect(isCreditError("timeout")).toBe(false);
    expect(streamErrorText(new Error("402 Insufficient credits"), "house")).toBe("ai_credit:house_key");
    expect(streamErrorText(new Error("402 Insufficient credits"), "own")).toBe("own_key:402 Insufficient credits");
    expect(streamErrorText(new Error("503 overloaded"), "house")).toBe("provider_unavailable");
    expect(streamErrorText("credit", "local")).toBe("provider_unavailable");
    expect(streamErrorText({ weird: true }, "house")).toBe("error");
  });
});

describe("on the page", () => {
  test("reads the 402 answer and the stream's error alike; anything else is not about credit", () => {
    expect(creditErrorOf("ai_credit:house_key")?.why).toBe("house_key");
    expect(creditErrorOf("ai_credit:credit")?.why).toBe("credit");
    const body = JSON.stringify({ error: "ai_credit", why: "credit", message: "m", credit: 2, resets: "r" });
    expect(creditErrorOf(body)).toEqual({ why: "credit", message: "m", credit: 2, resets: "r" });
    expect(creditErrorOf(JSON.stringify({ error: "ai_credit" }))?.why).toBe("house_key");
    expect(creditErrorOf('{"error": "other", "x": "ai_credit"}')).toBeNull();
    expect(creditErrorOf('"ai_credit" {broken')).toBeNull();
    expect(creditErrorOf("provider_unavailable")).toBeNull();
    expect(creditErrorOf(undefined)).toBeNull();
  });

  test("the credit left and the spend across apps, in words", () => {
    expect(dollars(1.2)).toBe("$1.20");
    expect(dollars(0.001)).toBe("under $0.01");
    expect(creditLeft(credit())).toBe("$1.20 of $2.00 left this month");
    expect(creditLeft(credit({ remaining: null }))).toBe("$1.20 of $2.00 left this month");
    expect(creditLeft(credit({ unlimited: true, credit: null }))).toBeNull();
    expect(creditLeft(null)).toBeNull();
    expect(spendByApp(credit({ by_app: { geothought: 0.1, minetrace: 0.3, coretrace: 0, other: 0.05 } }))).toBe("MineTrace $0.30 · GeoThought $0.10 · other $0.05");
    expect(spendByApp(credit({ by_app: {} }))).toBeNull();
  });

  test("their own endpoints from the platform's model settings: theirs only, never a key", () => {
    const st = { endpoints: [
      { id: "a", name: "Mine", base_url: "https://openrouter.ai/api/v1", model: "m", mine: true, key: "…1234", house: false },
      { id: "b", name: "Home GPU", base_url: "https://gateway.ai4wa.com/v1", model: "q", mine: false, house: true },
      { id: "c", name: "Odd", base_url: "not a url", model: "m", mine: true },
    ] };
    expect(ownEndpoints(st)).toEqual([
      { id: "a", name: "Mine", model: "m", host: "openrouter.ai", key: "…1234", base_url: "https://openrouter.ai/api/v1" },
      { id: "c", name: "Odd", model: "m", host: "", key: "", base_url: "not a url" },
    ]);
    expect(ownEndpoints(null)).toEqual([]);
    expect(ownEndpoints({ endpoints: "x" })).toEqual([]);
  });
});

// #1219: paid top-ups

const topup = (over: Partial<TopUpInfo> = {}): TopUpInfo => ({
  on: true, currency: "AUD", balance: 0, paid: 0, packs: [10, 25, 50], min: 5, max: 500, fee: 1.4, ...over,
});

describe("top-ups", () => {
  test("offered only when the platform offers them and the person's credit, not our key, is what stops the cloud model", () => {
    expect(topUpOffered(topup(), "credit")).toBe(true);
    expect(topUpOffered(topup(), null)).toBe(true);
    expect(topUpOffered(topup(), "house_key")).toBe(false);
    expect(topUpOffered(topup(), "credit", false)).toBe(false);
    expect(topUpOffered(topup({ on: false }), "credit")).toBe(false);
    expect(topUpOffered(null, "credit")).toBe(false);
    expect(topUpOffered(undefined, "credit")).toBe(false);
  });

  test("what a payment gives: less GST in Australia, over the fee", () => {
    expect(creditFor(14, 1.4, true)).toBe(9.09);
    expect(creditFor(14, 1.4, false)).toBe(10);
    expect(creditFor(10, 1.4, true)).toBe(6.49);
    expect(creditFor(10, 0, false)).toBe(7.14);
    expect(aud(9.091)).toBe("A$9.09");
    expect(aud(10)).toBe("A$10.00");
  });

  test("another amount is typed in dollars, between the least and the most", () => {
    expect(parseAmount("12", 5, 500)).toEqual({ ok: true, amount: 12 });
    expect(parseAmount(" A$12.50 ", 5, 500)).toEqual({ ok: true, amount: 12.5 });
    expect(parseAmount("$1,000", 5, 5000)).toEqual({ ok: true, amount: 1000 });
    expect(parseAmount("4.99", 5, 500)).toEqual({ ok: false, error: "The smallest top-up is A$5.00." });
    expect(parseAmount("501", 5, 500)).toEqual({ ok: false, error: "The largest top-up is A$500.00." });
    for (const bad of ["", "abc", "12.345", "-5", "1e3"]) expect(parseAmount(bad, 5, 500).ok).toBe(false);
  });

  test("back from Stripe: the address says how it went, and loses it", () => {
    expect(topUpReturn("?topup=success")).toBe("success");
    expect(topUpReturn("?a=1&topup=cancel")).toBe("cancel");
    expect(topUpReturn("?topup=granted")).toBeNull();
    expect(topUpReturn("")).toBeNull();
    expect(withoutTopUp("https://geo.nlp-tlp.org/map?x=1&topup=success#c")).toBe("https://geo.nlp-tlp.org/map?x=1#c");
    expect(withoutTopUp("https://minetrace.nlp-tlp.org/?topup=cancel")).toBe("https://minetrace.nlp-tlp.org/");
  });

  test("the payment has landed once the platform counts more paid", () => {
    expect(topUpLanded(topup({ paid: 14 }), topup({ paid: 28 }))).toBe(true);
    expect(topUpLanded(topup({ paid: 14 }), topup({ paid: 14 }))).toBe(false);
    expect(topUpLanded(null, topup({ paid: 10 }))).toBe(true);
    expect(topUpLanded(topup(), null)).toBe(false);
  });

  test("the menu's line: the balance, and whether it is in use", () => {
    expect(topUpLine(credit({ topup: topup({ balance: 8.31 }) }))).toBe("Top-up balance: A$8.31");
    expect(topUpLine(credit({ topup: topup({ balance: 8.31, using: true }) }))).toBe("Top-up balance: A$8.31, in use");
    expect(topUpLine(credit({ topup: topup() }))).toBeNull();
    expect(topUpLine(credit())).toBeNull();
    expect(topUpLine(null)).toBeNull();
  });

  test("a block carries the top-ups the platform said", () => {
    const b = blockOf(credit({ allowed: false, why: "credit", over: true, message: "m", topup: topup() }));
    expect(b?.topup?.on).toBe(true);
    expect(blockOf(credit({ allowed: false, why: "credit", message: "m" }))?.topup).toBeNull();
  });

  test("starting one asks this site's server, and only a Stripe page is followed", async () => {
    const ok = fake(() => Response.json({ id: "t", url: "https://checkout.stripe.com/c/pay/cs_test_1" }, { status: 201 }));
    expect(await startTopUp({ token: "tok", amount: 25, returnTo: "https://geo.nlp-tlp.org/map", fetcher: ok.f })).toEqual({ url: "https://checkout.stripe.com/c/pay/cs_test_1" });
    expect(ok.calls[0].url).toBe("/api/ai-credit/topup");
    expect(JSON.parse(String(ok.calls[0].init?.body))).toEqual({ amount_aud: 25, return_to: "https://geo.nlp-tlp.org/map" });
    expect((ok.calls[0].init?.headers as Record<string, string>).Authorization).toBe("Bearer tok");
    const elsewhere = fake(() => Response.json({ url: "https://evil.example.com/pay" }, { status: 201 }));
    expect(await startTopUp({ token: "t", amount: 10, returnTo: "x", fetcher: elsewhere.f })).toEqual({ error: "The payment page did not open. Try again in a minute." });
    const off = fake(() => Response.json({ error: "topups_off" }, { status: 503 }));
    expect(await startTopUp({ token: "t", amount: 10, returnTo: "x", fetcher: off.f })).toEqual({ error: "Top-ups are not available right now." });
    const said = fake(() => Response.json({ error: "amount", message: "A top-up is between A$5 and A$500." }, { status: 400 }));
    expect(await startTopUp({ token: "t", amount: 1, returnTo: "x", fetcher: said.f })).toEqual({ error: "A top-up is between A$5 and A$500." });
    const down = fake(() => { throw new Error("offline"); });
    expect(await startTopUp({ token: "t", amount: 10, returnTo: "x", fetcher: down.f })).toEqual({ error: "The site did not answer. Try again." });
  });
});

describe("the callout's choices", () => {
  const resets = "2026-12-31T16:00:00+00:00";
  test("past the free credit, with top-ups on: three, in the buttons' order, the credit in A$", () => {
    const c = creditChoices({ why: "credit", credit: 2, resets, topup: topup({ aud_per_usd: 1.55 }), local: true });
    expect(c.title).toBe("You have used this month's free AI credit");
    expect(c.lead).toBe("Your A$3.10 of free credit renews on 1 January. To keep going, pick one of three:");
    expect(c.items.map((i) => i.key)).toEqual(["topup", "local", "own"]);
    expect(c.items[0].line).toBe("Top up: buy more credit for the cloud model (from A$5.00)");
    expect(c.items[1].line).toBe("Use our GPUs: the local model, free and unlimited");
    expect(c.items[2].line).toBe("Use your own key: your own model provider, billed to you");
  });
  test("top-ups off: two; no rate: US$ said plainly; no local model: one", () => {
    const c = creditChoices({ why: "credit", credit: 2, resets: null, topup: topup({ on: false }), local: true });
    expect(c.items.map((i) => i.key)).toEqual(["local", "own"]);
    expect(c.lead).toBe("Your US$2.00 of free credit renews on the 1st of next month. To keep going, pick one of two:");
    const one = creditChoices({ why: "credit", credit: null, topup: null, local: false });
    expect(one.lead).toBe("It renews on the 1st of next month. To keep going, use your own key.");
  });
  test("our key out of money: no top-up, two choices", () => {
    const c = creditChoices({ why: "house_key", credit: 2, topup: topup(), local: true });
    expect(c.title).toBe("Our cloud model is out of credit for now");
    expect(c.items.map((i) => i.key)).toEqual(["local", "own"]);
    expect(c.lead).toMatch(/pick one of two:$/);
  });
  test("the free credit", () => {
    expect(freeCredit(2, topup({ aud_per_usd: 1.55 }))).toBe("A$3.10");
    expect(freeCredit(2, null)).toBe("US$2.00");
    expect(freeCredit(null)).toBe("");
  });
});
