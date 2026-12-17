import "server-only";
import { GoogleGenAI, type Content } from "@google/genai";
import { TOOLS } from "./tools";

/**
 * Jarvis's "brain". Tries each model in AI_MODELS in order and falls back to the next one
 * when a model is rate-limited or down, so the free tiers stretch further.
 *
 * AI_MODELS format: "provider:model,provider:model" — providers: gemini, groq.
 */
const DEFAULT_MODELS =
  "gemini:gemini-3.8-flash,gemini:gemini-3.5-flash-lite,groq:openai/gpt-oss-120b,groq:llama-3.3-70b-versatile";

const MAX_TOOL_ROUNDS = 6;

export interface Turn {
  role: "user" | "assistant";
  content: string;
}

export type ToolRunner = (name: string, args: Record<string, unknown>) => Promise<unknown>;

export interface AgentResult {
  text: string;
  model: string;
}

export async function runAgent(opts: {
  system: string;
  history: Turn[];
  runTool: ToolRunner;
}): Promise<AgentResult> {
  const models = (process.env.AI_MODELS || DEFAULT_MODELS)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .filter((m) => {
      if (m.startsWith("gemini:")) return !!process.env.GEMINI_API_KEY;
      if (m.startsWith("groq:")) return !!process.env.GROQ_API_KEY;
      return false;
    });
  if (!models.length) throw new Error("No AI provider configured. Add GEMINI_API_KEY (or GROQ_API_KEY) to your environment.");

  // If a model already changed data (e.g. created a task) and then failed, don't retry with
  // another model, or the change could happen twice.
  let toolsRan = false;
  const tracked = { ...opts, runTool: (n: string, a: Record<string, unknown>) => ((toolsRan = true), opts.runTool(n, a)) };

  let lastError: unknown;
  for (const entry of models) {
    const [provider, ...rest] = entry.split(":");
    const model = rest.join(":");
    try {
      const text =
        provider === "gemini" ? await runGemini(model, tracked) : await runGroq(model, tracked);
      return { text: text.trim() || "Done.", model: entry };
    } catch (err) {
      lastError = err;
      if (toolsRan) {
        console.error(`[jarvis] ${entry} failed after running tools:`, err);
        return { text: "Done. (I hit a hiccup while writing my reply, but the changes listed above went through.)", model: entry };
      }
      console.warn(`[jarvis] ${entry} failed, trying next model:`, err instanceof Error ? err.message : err);
    }
  }
  throw new Error(
    `All AI models failed. Last error: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
  );
}

// ---------------- Google Gemini ----------------

let gemini: GoogleGenAI | null = null;

async function runGemini(model: string, { system, history, runTool }: Parameters<typeof runAgent>[0]) {
  gemini ??= new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });
  const contents: Content[] = history.map((t) => ({
    role: t.role === "assistant" ? "model" : "user",
    parts: [{ text: t.content }],
  }));
  const config = {
    systemInstruction: system,
    tools: [
      {
        functionDeclarations: TOOLS.map((t) => ({
          name: t.name,
          description: t.description,
          parametersJsonSchema: t.parameters,
        })),
      },
    ],
  };

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const res = await gemini.models.generateContent({ model, contents, config });
    const calls = res.functionCalls;
    if (!calls?.length) return res.text ?? "";

    // Keep the model's own turn (it carries "thought signatures" Gemini needs to continue).
    const modelTurn = res.candidates?.[0]?.content;
    if (modelTurn) contents.push(modelTurn);

    const responses = [];
    for (const call of calls) {
      const output = await safeRun(runTool, call.name ?? "", call.args ?? {});
      responses.push({ functionResponse: { id: call.id, name: call.name, response: { output } } });
    }
    contents.push({ role: "user", parts: responses });
  }
  return "I got a bit tangled up doing that. Could you check your tasks and try again?";
}

// ---------------- Groq (OpenAI-compatible) ----------------

interface OAIMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[];
  tool_call_id?: string;
}

async function runGroq(model: string, { system, history, runTool }: Parameters<typeof runAgent>[0]) {
  const messages: OAIMessage[] = [
    { role: "system", content: system },
    ...history.map((t) => ({ role: t.role, content: t.content }) as OAIMessage),
  ];
  const tools = TOOLS.map((t) => ({
    type: "function",
    function: { name: t.name, description: t.description, parameters: t.parameters },
  }));

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ model, messages, tools, tool_choice: "auto", temperature: 0.7 }),
    });
    if (!res.ok) throw new Error(`Groq ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const json = await res.json();
    const msg: OAIMessage = json.choices?.[0]?.message;
    if (!msg) throw new Error("Groq returned no message");
    if (!msg.tool_calls?.length) return msg.content ?? "";

    messages.push({ role: "assistant", content: msg.content ?? null, tool_calls: msg.tool_calls });
    for (const call of msg.tool_calls) {
      let args: Record<string, unknown> = {};
      try {
        args = JSON.parse(call.function.arguments || "{}");
      } catch {
        /* model sent bad JSON; run with no args so it gets an error back */
      }
      const output = await safeRun(runTool, call.function.name, args);
      messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(output) });
    }
  }
  return "I got a bit tangled up doing that. Could you check your tasks and try again?";
}

async function safeRun(runTool: ToolRunner, name: string, args: Record<string, unknown>) {
  try {
    return await runTool(name, args);
  } catch (err) {
    const message =
      err && typeof err === "object" && "message" in err ? String((err as { message: unknown }).message) : String(err);
    return { error: message };
  }
}
