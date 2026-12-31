// The models a business can pick as its AI employee's brain: OpenRouter's catalogue, cut to the makers in
// MODEL_PROVIDERS and to models that read text and images, write only text and can use tools (the agent
// works through tools). PDFs and other files reach every one of them: OpenRouter passes them to a model
// that reads files and turns them into text for one that doesn't.
import { MODEL_IDS, MODEL_SETS, MODEL_PROVIDERS, modelFor, type ModelJob, type ModelOption, type Settings } from "@emplio/shared";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { APICallError, wrapLanguageModel, type LanguageModelMiddleware } from "ai";
import type { FastifyInstance } from "fastify";
import { context } from "./auth";
import type { Bill } from "./credit";
import { cloud } from "./cloud";

type Raw = {
  id: string;
  name: string;
  context_length: number;
  architecture: { input_modalities: string[]; output_modalities: string[] };
  pricing: { prompt: string; completion: string };
  supported_parameters?: string[];
};

// each maker's family, so Google's image and music models, Gemma etc. stay out
const FAMILY: Record<string, RegExp> = { google: /gemini/, "x-ai": /grok/, "z-ai": /glm/ };

const fits = (m: Raw) => {
  const [provider, rest = ""] = m.id.split("/");
  const { input_modalities: input, output_modalities: output } = m.architecture;
  return (
    MODEL_PROVIDERS.some((p) => p.key === provider) &&
    !rest.includes(":") && // the :batch and :free copies of a model
    (FAMILY[provider!]?.test(rest) ?? true) &&
    input.includes("text") &&
    input.includes("image") &&
    output.length === 1 &&
    output[0] === "text" &&
    !!m.supported_parameters?.includes("tools")
  );
};

const perMillion = (price: string) => Math.round(Number(price) * 1e6 * 1000) / 1000;

// models: the picker's list; images: the image model picker's; tools: every OpenRouter model id, and whether it can
// use tools (a custom pick); painters: every one that makes pictures (a custom image pick)
let cached: { at: number; models: ModelOption[]; images: ModelOption[]; tools: Map<string, boolean>; painters: Set<string> } | null = null;
const FRESH_MS = 60 * 60 * 1000;

// Newest first within each maker (OpenRouter lists newest first). A failed refresh keeps the last list.
export const listModels = async () => (await catalogue()).models.filter((m) => !banned.has(m.id));
export const listImageModels = async () => (await catalogue()).images.filter((m) => !banned.has(m.id));

// Models our OpenRouter account blocks answer every call with 403 "Model … is banned", so they never reply (#314,
// #352: Gemini 4 Neon and Carbon), yet the public catalogue lists them, and only a management key can read the
// account's block list. So each listed model is asked once a day with a 1-token call, and blocked ones are hidden.
// ponytail: about a cent a day; a management key's guardrails list would make it free. A business's own key may block
// other models: not checked
const banned = new Set<string>();
const askedAt = new Map<string, number>();
const ASK_AGAIN_MS = 24 * 60 * 60 * 1000;
async function checkBans(ids: string[]) {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key || process.env.NODE_ENV === "test") return;
  const due = ids.filter((id) => Date.now() - (askedAt.get(id) ?? 0) > ASK_AGAIN_MS);
  for (let i = 0; i < due.length; i += 8)
    await Promise.all(
      due.slice(i, i + 8).map(async (id) => {
        askedAt.set(id, Date.now());
        try {
          const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
            method: "POST",
            headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
            body: JSON.stringify({ model: id, messages: [{ role: "user", content: "hi" }], max_tokens: 1, ...routing(id) }),
            signal: AbortSignal.timeout(20_000),
          });
          if (res.status === 403 && /is banned/i.test(await res.text())) banned.add(id);
          else banned.delete(id);
        } catch {}
      }),
    );
}

// A model typed in by name ("Custom" in the picker): any OpenRouter model, if it can use tools (the agent
// works through them). null when it can; else why not.
export async function customModelProblem(id: string) {
  const tools = (await catalogue()).tools.get(id);
  if (banned.has(id)) return "Emplio's AI account doesn't allow that model.";
  return tools === undefined ? "OpenRouter has no model by that name." : tools ? null : "that model can't use tools, which Emplio needs.";
}

// The same for the image model: any OpenRouter model that makes pictures.
export async function customImageModelProblem(id: string) {
  const c = await catalogue();
  return c.painters.has(id) ? null : c.tools.has(id) ? "that model doesn't make pictures." : "OpenRouter has no model by that name.";
}

// a maker's model that takes words and makes pictures (and isn't a :free or :batch copy)
const paints = (m: Raw) =>
  m.architecture.input_modalities.includes("text") && m.architecture.output_modalities.includes("image") && !m.id.includes(":");

async function catalogue() {
  if (cached && Date.now() - cached.at < FRESH_MS) return cached;
  try {
    const res = await fetch("https://openrouter.ai/api/v1/models", { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`OpenRouter models: ${res.status}`);
    const { data } = (await res.json()) as { data: Raw[] };
    const option = (m: Raw): ModelOption => ({
      id: m.id,
      name: m.name.replace(/^[^:]+:\s*/, ""), // "OpenAI: GPT-5" → "GPT-5"
      provider: m.id.split("/")[0] as ModelOption["provider"],
      context: m.context_length,
      input: perMillion(m.pricing.prompt),
      output: perMillion(m.pricing.completion),
    });
    const painters = data.filter(paints);
    cached = {
      at: Date.now(),
      models: data.filter(fits).map(option),
      images: painters.filter((m) => MODEL_PROVIDERS.some((p) => p.key === m.id.split("/")[0])).map(option),
      tools: new Map(data.map((m) => [m.id, !!m.supported_parameters?.includes("tools")])),
      painters: new Set(painters.map((m) => m.id)),
    };
    void checkBans([...cached.models, ...cached.images].map((m) => m.id));
  } catch (error) {
    if (!cached) throw error;
  }
  return cached;
}

// Hosts the free router may not use: Google AI Studio's free pool is nearly always rate-limited, and
// AtlasCloud's preview models break off mid-reply. ponytail: hand-kept; revisit when free replies fail again
const FREE_SKIP = ["google-ai-studio", "atlas-cloud"];
// Only hosts that neither keep nor train on what we send: chats can hold the business's Google data, which
// Google's Limited Use rules say may never train AI models (privacy page says so too). This can leave the
// free router with fewer, slower hosts.
const routing = (id: string) => ({ provider: { data_collection: "deny" as const, ...(id === MODEL_IDS.free ? { ignore: FREE_SKIP } : {}) } });

// What OpenRouter charged for one call (its usage.cost, in dollars), taken from the business's credit (credit.ts).
const costOf = (usage: { raw?: unknown }) => Number((usage.raw as { cost?: number } | undefined)?.cost ?? 0);
const metering = (bill: Bill, id: string, ownKey: boolean): LanguageModelMiddleware => ({
  specificationVersion: "v4",
  wrapGenerate: async ({ doGenerate }) => {
    const result = await doGenerate();
    cloud.credit.chargeQuietly(bill, "ai", costOf(result.usage), bill.agent ? `${id} · ${bill.agent}` : id, { ownKey });
    return result;
  },
  wrapStream: async ({ doStream }) => {
    const result = await doStream();
    const stream = result.stream.pipeThrough(
      new TransformStream({
        transform(part, out) {
          if (part.type === "finish") cloud.credit.chargeQuietly(bill, "ai", costOf(part.usage), bill.agent ? `${id} · ${bill.agent}` : id, { ownKey });
          out.enqueue(part);
        },
      }),
    );
    return { ...result, stream };
  },
});

// The provider puts a cache mark on an assistant message beside its text, where OpenRouter doesn't pass it on to
// Anthropic; inside the text it does. Only the next-step card marks one (next-step.ts): checked Nov 28, the card read
// the chat from the cache with this and nothing without it.
// ponytail: a rewrite of the request body; drop it once the provider marks assistant text itself
export function markInText(body: string) {
  const b = JSON.parse(body) as { messages?: { role: string; content: unknown; cache_control?: unknown }[] };
  let moved = false;
  for (const m of b.messages ?? [])
    if (m.role === "assistant" && m.cache_control && typeof m.content === "string") {
      m.content = [{ type: "text", text: m.content, cache_control: m.cache_control }];
      delete m.cache_control;
      moved = true;
    }
  return moved ? JSON.stringify(b) : body;
}
const markingFetch: typeof fetch = Object.assign(
  (url: Parameters<typeof fetch>[0], init?: RequestInit) =>
    fetch(url, typeof init?.body === "string" && init.body.includes('"cache_control"') ? { ...init, body: markInText(init.body) } : init),
  { preconnect: fetch.preconnect },
);

// Names the app on OpenRouter (its activity page and app rankings) for every request
const attribution = { appName: "Emplio", appUrl: "https://emplio.app", fetch: markingFetch };
// ours reads OPENROUTER_API_KEY from the environment, like the provider's default instance did
const ours = createOpenRouter(attribution);
// Dollars left on our OpenRouter account (not a business's own key); null when it can't be read
export async function creditLeft(): Promise<number | null> {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) return null;
  try {
    const r = await fetch("https://openrouter.ai/api/v1/credits", { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(10_000) });
    const d = ((await r.json()) as { data?: { total_credits?: number; total_usage?: number } }).data;
    return r.ok && d ? (d.total_credits ?? 0) - (d.total_usage ?? 0) : null;
  } catch {
    return null;
  }
}

// The host is busy (429): try again three times quickly, then after 10, 20 and 30 s, before the reply fails. The
// SDK's own retries (all within ~6 s) are switched off for it by marking the last 429 not retryable, so the
// waits don't multiply. ponytail: fixed waits; the host's Retry-After (often 60 s) is ignored on purpose.
const BUSY_WAITS = [1_000, 1_000, 10_000, 20_000, 30_000];
const busy = (e: unknown) => APICallError.isInstance(e) && e.statusCode === 429;
const pause = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((done, fail) => {
    if (signal?.aborted) return fail(signal.reason);
    const t = setTimeout(() => (signal?.removeEventListener("abort", stop), done()), ms);
    const stop = () => (clearTimeout(t), fail(signal?.reason));
    signal?.addEventListener("abort", stop, { once: true });
  });
export const retryBusy = (waits = BUSY_WAITS): LanguageModelMiddleware => {
  const again = async <T>(call: () => PromiseLike<T>, signal?: AbortSignal) => {
    for (let i = 0; ; i++)
      try {
        return await call();
      } catch (e) {
        if (!busy(e)) throw e;
        if (i >= waits.length) throw Object.assign(e as APICallError, { isRetryable: false });
        await pause(waits[i], signal);
      }
  };
  return {
    specificationVersion: "v4",
    wrapGenerate: ({ doGenerate, params }) => again(doGenerate, params.abortSignal),
    wrapStream: ({ doStream, params }) => again(doStream, params.abortSignal),
  };
};

// The host went quiet partway through an answer, its line still open (Dec 28: a job sat on half a step for 8 minutes, and
// nothing ended it). The call is dropped and made again, inside the same reply. Longer while it thinks or hasn't begun:
// some models say nothing then. Healthy answers from Haiku and Sonnet paused 2 s at most (Dec 28).
// ponytail: words already shown before the silence are said again; the dropped call's cost is ours, never charged on
const QUIET = { writing: 60_000, thinking: 180_000 };
const SILENT = Symbol("silent");
const within = async <T>(work: PromiseLike<T>, ms: number): Promise<T | typeof SILENT> => {
  let t: ReturnType<typeof setTimeout>;
  const late = new Promise<typeof SILENT>((done) => (t = setTimeout(() => done(SILENT), ms)));
  return Promise.race([work, late]).finally(() => clearTimeout(t));
};
const NO_COUNT = { inputTokens: { total: undefined, noCache: undefined, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: undefined, text: undefined, reasoning: undefined } };
export const retryQuiet = (quiet = QUIET, tries = 2): LanguageModelMiddleware => ({
  specificationVersion: "v4",
  wrapStream: async ({ model, params }) => {
    const gone = (why: string) => console.warn(`${model.modelId} went quiet ${why}`);
    let left = tries;
    let drop = () => {};
    const open = async () => {
      for (;;) {
        const stop = new AbortController();
        drop = () => stop.abort();
        const call = model.doStream({ ...params, abortSignal: params.abortSignal ? AbortSignal.any([params.abortSignal, stop.signal]) : stop.signal });
        const got = await within(call, quiet.thinking);
        if (got !== SILENT) return got;
        void Promise.resolve(call).catch(() => {});
        drop();
        if (!left--) throw new Error("the AI service didn't answer");
        gone("before it began: asked again");
      }
    };
    const first = await open();
    let from = first.stream.getReader();
    // what's begun and not ended, by id; the half-written step takes the new one's place under the same id
    const begun = new Map<string, "text" | "reasoning" | "tool">();
    const as = new Map<string, string>();
    let half: string | undefined;
    let [called, finished, again, writing] = [false, false, false, false];
    const stream = new ReadableStream({
      async pull(out) {
        for (;;) {
          const got = await within(from.read(), writing ? quiet.writing : quiet.thinking);
          if (got === SILENT) {
            drop();
            void from.cancel().catch(() => {});
            if (finished) return out.close();
            for (const [id, kind] of begun) kind === "tool" ? (half = id) : out.enqueue({ type: `${kind}-end` as const, id });
            begun.clear();
            // a step it asked for is already being done: never asked for twice. The reply goes on from what that gave
            if (called) {
              gone("after asking for a step: carried on from it");
              out.enqueue({ type: "finish", finishReason: { unified: "tool-calls", raw: undefined }, usage: NO_COUNT });
              return out.close();
            }
            if (!left--) throw new Error("the AI service stopped answering partway");
            gone("partway: asked again");
            from = (await open()).stream.getReader();
            [again, writing] = [true, false];
            continue;
          }
          if (got.done) return out.close();
          let part = got.value;
          // by what came last: thinking stays open till the end on some hosts
          if (part.type !== "response-metadata") writing = /^(text|tool-input)-(start|delta)$/.test(part.type);
          if (part.type === "stream-start" && again) continue;
          if (part.type === "tool-input-start" && half) as.set(part.id, half), (half = undefined);
          if ("id" in part && typeof part.id === "string" && as.has(part.id)) part = { ...part, id: as.get(part.id)! } as typeof part;
          if (part.type === "tool-call") (called = true), as.has(part.toolCallId) && (part = { ...part, toolCallId: as.get(part.toolCallId)! });
          if (part.type === "text-start") begun.set(part.id, "text");
          else if (part.type === "reasoning-start") begun.set(part.id, "reasoning");
          else if (part.type === "tool-input-start") begun.set(part.id, "tool");
          else if (part.type === "text-end" || part.type === "reasoning-end" || part.type === "tool-input-end") begun.delete(part.id);
          else if (part.type === "finish") finished = true;
          return out.enqueue(part);
        }
      },
      cancel: (why) => (drop(), from.cancel(why)),
    });
    return { ...first, stream };
  },
});

// Claude's earlier thinking is tied to everything before it (instructions, tools, messages), and we change that: a fold into
// notes, a saved preference. Claude 5.6 may refuse such a chat outright (a 400), and it would then fail every time: asked
// again without the earlier thinking. Dec 30: none of OpenRouter's hosts refused yet, but each may start to.
// ponytail: a refused chat is refused first on every step; costs a moment, not money
const strayThinking = (e: unknown) =>
  APICallError.isInstance(e) && e.statusCode === 400 && /signature.{0,8}in.{0,4}thinking|bound to a different conversation/i.test(`${e.message} ${e.responseBody ?? ""}`);
type Prompt = Parameters<NonNullable<LanguageModelMiddleware["wrapStream"]>>[0]["params"]["prompt"];
const unthought = <T extends { providerOptions?: Record<string, any> }>(it: T): T => {
  if (!it.providerOptions?.openrouter?.reasoning_details) return it;
  const { reasoning_details: _, ...openrouter } = it.providerOptions.openrouter;
  return { ...it, providerOptions: { ...it.providerOptions, openrouter } };
};
export const withoutThinking = (prompt: Prompt): Prompt =>
  prompt.map((m) => (m.role === "assistant" ? { ...unthought(m), content: m.content.filter((p) => p.type !== "reasoning").map(unthought) } : m));
export const retryUnthought = (): LanguageModelMiddleware => ({
  specificationVersion: "v4",
  wrapGenerate: async ({ doGenerate, model, params }) => {
    try {
      return await doGenerate();
    } catch (e) {
      if (!strayThinking(e)) throw e;
      return model.doGenerate({ ...params, prompt: withoutThinking(params.prompt) });
    }
  },
  wrapStream: async ({ doStream, model, params }) => {
    try {
      return await doStream();
    } catch (e) {
      if (!strayThinking(e)) throw e;
      return model.doStream({ ...params, prompt: withoutThinking(params.prompt) });
    }
  },
});

// A model to run, on the business's own OpenRouter key when it gave one, else on ours; each call's cost is
// charged to `bill`'s business.
// for one-line answers of our own (a chat's title, where a note goes): fast and cheap, whatever a chat runs on
export const NAMING_MODEL = MODEL_IDS.naming;
export const model = (settings: Pick<Settings, "openrouterKey">, id: string, bill: Bill) =>
  wrapLanguageModel({
    model: (settings.openrouterKey ? createOpenRouter({ apiKey: settings.openrouterKey, ...attribution }) : ours)(id, routing(id)),
    middleware: [metering(bill, id, !!settings.openrouterKey), retryQuiet(), retryBusy(), retryUnthought(), ...cloud.wrapModel(id, !!settings.openrouterKey)],
  });

// The model a job runs on (modelFor), ready to call.
export const modelForJob = <J extends ModelJob>(settings: Pick<Settings, "modelSet" | "openrouterKey" | J>, job: J, bill: Bill) =>
  model(settings, modelFor(settings, job), bill);

// Outside a job's first go (job-tools.ts), only Sonnet or better keeps tools. TOOL_MODEL: takes over a job that got stuck
export const TOOL_MODEL = MODEL_SETS.default.chatModel;
export const makesTools = (id: string) => /claude-(sonnet|opus|fable)/.test(id);

export async function modelRoutes(app: FastifyInstance) {
  app.get<{ Querystring: { kind?: string } }>("/models", async (req, reply) => {
    if (!(await context(req, reply))) return;
    return req.query.kind === "image" ? listImageModels() : listModels();
  });
}
