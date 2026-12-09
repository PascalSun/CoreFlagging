import { convertToModelMessages, stepCountIs, streamText, type UIMessage } from "ai";
import { cleanHistory, describeOpen, noteSelections } from "@/lib/ai/history";

import { chatKey, chatModel, chatModelId, chatTag, localModelNow } from "@/lib/ai/provider";
import { beforeTurn, streamErrorText, turnCost } from "@/lib/ai/credit";
import { coretracePrompt, coretraceTools } from "@/lib/ai/coretrace-tools";

// The CoreFlagging assistant. Same sign-in rule and usage log as the platform's assistant
// (/api/chat); its own tools read the core-scan API with the reader's token.

export const runtime = "nodejs";
export const maxDuration = 60;

const MODEL = chatModelId();
const PLATFORM = (process.env.PLATFORM_API_URL ?? process.env.NEXT_PUBLIC_PLATFORM_URL ?? "http://localhost:8001").replace(/\/$/, "");
const SERVICE_TOKEN = process.env.PLATFORM_API_TOKEN;

function bearer(req: Request): string | null {
  const h = req.headers.get("authorization") ?? "";
  return h.startsWith("Bearer ") ? h.slice(7) : null;
}

async function verified(token: string): Promise<boolean> {
  try {
    const res = await fetch(`${PLATFORM}/authenticate/api/me/`, { headers: { Authorization: `Bearer ${token}` } });
    return res.ok && Boolean(((await res.json()) as { verified?: boolean }).verified);
  } catch { return false; }
}

async function log(token: string, row: Record<string, unknown>): Promise<void> {
  try {
    await fetch(`${PLATFORM}/chats/logs/`, {
      method: "POST", headers: { "content-type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ kind: "chat", model: MODEL, ...row, metadata: { site: "coretrace", ...((row.metadata as object) ?? {}) } }),
    });
  } catch (e) { console.error("[coretrace chat] log failed", e); }
}

export async function POST(req: Request) {
  const token = bearer(req);
  if (!token || !(await verified(token))) return Response.json({ error: "unauthorized" }, { status: 401 });
  let body: { messages?: UIMessage[]; llm?: string; context?: { hole?: string | null; m?: number | null; model?: string | null } };
  try { body = await req.json(); } catch { return Response.json({ error: "invalid_json" }, { status: 400 }); }
  const messages = body.messages;
  // #1215: the person's own key (fetched here, never sent to the page), or, on the platform's key, their AI credit
  const { own, stop } = await beforeTurn({ platform: PLATFORM, serviceToken: SERVICE_TOKEN, token, llm: body.llm, house: (l) => chatKey(l) === "house" });
  if (stop) return stop;
  const key = chatKey(body.llm, own);
  // cloud or local, as picked in the chat bar; local is the smaller model while the 5090's queue is deep
  const local = own ? undefined : await localModelNow(body.llm);
  const modelId = chatModelId(body.llm, local, own);
  if (!Array.isArray(messages) || messages.length === 0) return Response.json({ error: "no_messages" }, { status: 400 });
  const last = [...messages].reverse().find((m) => m.role === "user");
  const question = (last?.parts ?? []).filter((p) => p.type === "text").map((p) => (p as { text: string }).text).join("").slice(0, 8000);
  const tools = coretraceTools(token);
  const open = describeOpen(body.context);
  const result = streamText({
    model: chatModel(body.llm, local, own),
    system: coretracePrompt(body.context ?? {}, req.headers.get("x-locale") ?? undefined) + (open ? " An earlier question asked while something else was open starts with a note of what was open; its answer was about that, not this." : ""),
    // past reasoning, unanswered repeats and tool calls without a result go; an earlier question says what was open
    // when it was asked, if that was not what is open now
    messages: await convertToModelMessages(noteSelections(cleanHistory(messages), open), { tools }),
    tools,
    stopWhen: stepCountIs(12),
    onFinish: async (e) => {
      const u = (e as { totalUsage?: { inputTokens?: number; outputTokens?: number; totalTokens?: number } }).totalUsage ?? {};
      const cost = key === "house" ? turnCost(e.steps) : null;
      await log(token, { model: modelId, status: "ok", ...(cost != null ? { cost } : {}), question, answer: e.text ?? "", input_tokens: u.inputTokens ?? null, output_tokens: u.outputTokens ?? null, total_tokens: u.totalTokens ?? null, finish_reason: e.finishReason ?? "", metadata: { key } });
    },
    onError: async (e) => {
      const er = (e as { error?: unknown }).error ?? e;
      await log(token, { model: modelId, status: "error", question, answer: "", metadata: { key, error: er instanceof Error ? er.message : String(er) } });
    },
  });
  return result.toUIMessageStreamResponse({
    // which model wrote this answer, shown beside it (and kept with the saved conversation)
    messageMetadata: ({ part }) => (part.type === "start" ? chatTag(body.llm, local, own) : undefined),
    // OpenRouter refusing the platform's key for want of credit: the page offers the person's own key or the local model
    onError: (error) => streamErrorText(error, key),
  });
}
