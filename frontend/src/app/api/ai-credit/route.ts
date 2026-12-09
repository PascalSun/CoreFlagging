import { ownEndpoints, type AICredit, type OwnEndpoint } from "@/lib/ai/credit";

// The chat bar's AI credit and the person's own model keys (#1215), with their bearer, from the platform: GET → their
// credit this month (every app) and their own endpoints (never a key); POST {name, base_url, model, api_key} adds one
// to the platform's one key store (the same as GeoThought's Model settings) and answers the new list. The key goes on
// to the platform and is never sent back.

export const dynamic = "force-dynamic";

const PLATFORM = (process.env.PLATFORM_API_URL ?? process.env.NEXT_PUBLIC_PLATFORM_URL ?? "http://localhost:8001").replace(/\/$/, "");
const LLM = `${PLATFORM}/geothought/api/llm/`;

function bearer(req: Request): string | null {
  const h = req.headers.get("authorization") ?? "";
  return h.startsWith("Bearer ") ? h.slice(7) : null;
}

const json = async (r: Request | Response) => { try { return await r.json(); } catch { return null; } };
const priv = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

export async function GET(req: Request) {
  const token = bearer(req);
  if (!token) return priv({ error: "unauthorized" }, 401);
  const auth = { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" as const };
  const [c, l] = await Promise.all([
    fetch(`${PLATFORM}/api/ai-credit/`, auth).catch(() => null),
    fetch(LLM, auth).catch(() => null),
  ]);
  const credit = c?.ok ? ((await json(c)) as AICredit | null) : null;
  const endpoints: OwnEndpoint[] = l?.ok ? ownEndpoints(await json(l)) : [];
  return priv({ credit, endpoints });
}

export async function POST(req: Request) {
  const token = bearer(req);
  if (!token) return priv({ error: "unauthorized" }, 401);
  const b = (await json(req)) as Record<string, unknown> | null;
  const body = { name: String(b?.name ?? "").slice(0, 80), base_url: String(b?.base_url ?? "").slice(0, 300),
                 model: String(b?.model ?? "").slice(0, 160), api_key: String(b?.api_key ?? "").slice(0, 500) };
  const r = await fetch(`${LLM}endpoints/`, {
    method: "POST", cache: "no-store",
    headers: { "content-type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify(body),
  }).catch(() => null);
  if (!r) return priv({ error: "The platform did not answer. Try again in a minute." }, 502);
  const got = await json(r);
  if (!r.ok) return priv({ error: (got as { error?: string } | null)?.error ?? `the platform said ${r.status}` }, r.status === 401 ? 401 : 400);
  return priv({ endpoints: ownEndpoints(got) }, 201);
}
