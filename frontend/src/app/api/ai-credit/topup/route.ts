// A top-up of AI credit (#1219), with the person's bearer: POST {amount_aud, return_to} → the platform makes a Stripe
// Checkout Session and answers {id, url}; the page then goes to url. The platform checks the amount (A$5–A$500) and
// that return_to is one of our apps; nothing is granted here (only Stripe's webhook to the platform adds credit).
// The same file in the hub, MineTrace and CoreFlagging: change all three.

export const dynamic = "force-dynamic";

const PLATFORM = (process.env.PLATFORM_API_URL ?? process.env.NEXT_PUBLIC_PLATFORM_URL ?? "http://localhost:8001").replace(/\/$/, "");

const priv = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

export async function POST(req: Request) {
  const h = req.headers.get("authorization") ?? "";
  if (!h.startsWith("Bearer ")) return priv({ error: "unauthorized" }, 401);
  const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const body = { amount_aud: typeof b?.amount_aud === "number" || typeof b?.amount_aud === "string" ? b.amount_aud : null,
                 return_to: String(b?.return_to ?? "").slice(0, 2000) };
  const r = await fetch(`${PLATFORM}/api/ai-credit/topup/`, {
    method: "POST", cache: "no-store", signal: AbortSignal.timeout(20000),
    headers: { "content-type": "application/json", Authorization: h }, body: JSON.stringify(body),
  }).catch(() => null);
  if (!r) return priv({ error: "unavailable", message: "The platform did not answer. Try again in a minute." }, 502);
  const got = await r.json().catch(() => null);
  return priv(got ?? { error: `the platform said ${r.status}` }, r.status);
}
