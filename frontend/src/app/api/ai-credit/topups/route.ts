// The person's own top-ups and their credit this month, for the account page "AI credit & keys"
// (PascalSun/Groundwork#1219), with their bearer: GET → the platform's /api/ai-credit/topups/ (never anyone else's).
// The same file in the hub, MineTrace, CoreFlagging and GeoThought.

export const dynamic = "force-dynamic";

const PLATFORM = (process.env.PLATFORM_API_URL ?? process.env.NEXT_PUBLIC_PLATFORM_URL ?? "http://localhost:8001").replace(/\/$/, "");

const priv = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

export async function GET(req: Request) {
  const h = req.headers.get("authorization") ?? "";
  if (!h.startsWith("Bearer ")) return priv({ error: "unauthorized" }, 401);
  const r = await fetch(`${PLATFORM}/api/ai-credit/topups/`, { headers: { Authorization: h }, cache: "no-store" }).catch(() => null);
  if (!r) return priv({ error: "The platform did not answer. Try again in a minute." }, 502);
  const got = await r.json().catch(() => null);
  return priv(got ?? { error: `the platform said ${r.status}` }, r.status);
}
