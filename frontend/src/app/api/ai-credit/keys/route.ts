import { ownEndpoints } from "@/lib/ai/credit";

// The person's own model keys on the account page "AI credit & keys" (PascalSun/Groundwork#1219), with their bearer,
// through the platform's one key store (/geothought/api/llm/, the same as GeoThought's Model settings):
//   PATCH  {id, name?, base_url?, model?, api_key?}   edit one (a key left out stays as it is)
//   DELETE ?id=                                        delete one
//   POST   {id}                                        one short test call on it
// Each is first checked against the person's own list: never someone else's, never a house endpoint (staff edit
// those in GeoThought). The answer is their own keys after (never a key, only its last four characters).
// Adding one is POST /api/ai-credit. The same file in the hub, MineTrace, CoreFlagging and GeoThought.

export const dynamic = "force-dynamic";

const PLATFORM = (process.env.PLATFORM_API_URL ?? process.env.NEXT_PUBLIC_PLATFORM_URL ?? "http://localhost:8001").replace(/\/$/, "");
const LLM = `${PLATFORM}/geothought/api/llm/`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const priv = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
const json = async (r: Request | Response) => { try { return await r.json(); } catch { return null; } };

function bearer(req: Request): string | null {
  const h = req.headers.get("authorization") ?? "";
  return h.startsWith("Bearer ") ? h.slice(7) : null;
}

/** The person's bearer and the id, when the id is one of their own endpoints; else the answer to give. */
async function own(req: Request, id: unknown): Promise<{ token: string; id: string } | Response> {
  const token = bearer(req);
  if (!token) return priv({ error: "unauthorized" }, 401);
  if (typeof id !== "string" || !UUID.test(id)) return priv({ error: "no such key of yours" }, 404);
  const r = await fetch(LLM, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" }).catch(() => null);
  if (!r) return priv({ error: "The platform did not answer. Try again in a minute." }, 502);
  if (!r.ok) return priv({ error: `the platform said ${r.status}` }, r.status === 401 ? 401 : 502);
  return ownEndpoints(await json(r)).some((e) => e.id === id) ? { token, id } : priv({ error: "no such key of yours" }, 404);
}

async function forward(token: string, path: string, init: RequestInit): Promise<Response> {
  const r = await fetch(`${LLM}${path}`, {
    ...init, cache: "no-store", headers: { "content-type": "application/json", Authorization: `Bearer ${token}` },
  }).catch(() => null);
  if (!r) return priv({ error: "The platform did not answer. Try again in a minute." }, 502);
  const got = await json(r);
  if (!r.ok) return priv({ error: (got as { error?: string } | null)?.error ?? `the platform said ${r.status}` }, r.status === 401 ? 401 : 400);
  return path === "test/" ? priv(got) : priv({ endpoints: ownEndpoints(got) });
}

export async function PATCH(req: Request) {
  const b = (await json(req)) as Record<string, unknown> | null;
  const ok = await own(req, b?.id);
  if (ok instanceof Response) return ok;
  const body: Record<string, string> = {};
  for (const [k, n] of [["name", 80], ["base_url", 300], ["model", 160], ["api_key", 500]] as const) {
    if (typeof b?.[k] === "string") body[k] = (b[k] as string).slice(0, n);
  }
  return forward(ok.token, `endpoints/${ok.id}/`, { method: "PATCH", body: JSON.stringify(body) });
}

export async function DELETE(req: Request) {
  const ok = await own(req, new URL(req.url).searchParams.get("id"));
  if (ok instanceof Response) return ok;
  return forward(ok.token, `endpoints/${ok.id}/`, { method: "DELETE" });
}

export async function POST(req: Request) {
  const b = (await json(req)) as Record<string, unknown> | null;
  const ok = await own(req, b?.id);
  if (ok instanceof Response) return ok;
  return forward(ok.token, "test/", { method: "POST", body: JSON.stringify({ id: ok.id }) });
}
