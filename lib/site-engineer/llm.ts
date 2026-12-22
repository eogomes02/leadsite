import { z } from "zod";
import type { AppDatabase } from "../db";
import { safeFetch, SafeFetchError, type SafeFetchImplementation } from "../security/safe-fetch";
import { providerEndpoint, readLLMKey, readLLMSettings, type LLMSettings } from "./llm-settings";
import { applySitePatch, interpretLocalCommand, patchSchema } from "./patches";
import { ENGINEER_PROMPT } from "./prompts";
import type { SiteSpec } from "./spec";
import { authorizeModelPatch } from "./patch-policy";
type Options = { fetchImpl?: SafeFetchImplementation; secret?: Uint8Array };
class LLMRequestError extends Error {}
export interface LLMProvider { id: LLMSettings["provider"]; generateSpec(input: { spec: SiteSpec; prompt: string; repair?: string }, signal: AbortSignal): Promise<unknown>; test(signal: AbortSignal): Promise<{ ok: boolean; message: string }> }
export function configuredProvider(db: AppDatabase, options: Options = {}): LLMProvider {
  const config = readLLMSettings(db);
  async function request(models: boolean, input?: { spec: SiteSpec; prompt: string; repair?: string }, signal?: AbortSignal) {
    const url = providerEndpoint(config, models), local = url.startsWith("http://127.0.0.1:");
    if (!local && !config.cloudConsent) throw new Error("Autorize o envio dos dados do negócio e o possível custo nas configurações de IA.");
    const key = await readLLMKey(db, config.provider, options.secret);
    if (["openai", "anthropic"].includes(config.provider) && !key) throw new Error("Configure a chave do provedor de IA.");
    const headers: Record<string, string> = { "Content-Type": "application/json", Accept: "application/json" };
    if (key) headers.Authorization = `Bearer ${key}`;
    if (config.provider === "anthropic") headers["anthropic-version"] = "2026-10-21";
    const payload = input ? { authorizedRequest: input.prompt, design: { niche: input.spec.brand.niche, style: input.spec.brand.style, primary: input.spec.brand.primary, titleScale: input.spec.brand.titleScale, sections: input.spec.sections.map(({ id, type }) => ({ id, type })) }, ...(input.repair ? { validationError: input.repair } : {}) } : null;
    const messages = [{ role: "system", content: ENGINEER_PROMPT }, { role: "user", content: JSON.stringify(payload) }];
    const body = config.provider === "ollama" ? { model: config.model, messages, stream: false, format: "json" } : config.provider === "anthropic" ? { model: config.model, max_tokens: 4000, system: ENGINEER_PROMPT, messages: [messages[1]] } : { model: config.model, messages, stream: false, response_format: { type: "json_object" }, ...(config.provider === "openai" ? { max_completion_tokens: 4000 } : { max_tokens: 4000 }) };
    const response = await safeFetch(url, { method: models ? "GET" : "POST", headers, ...(!models ? { body: JSON.stringify(body) } : {}) }, { profile: "llm", maxRedirects: 0, ...(local && config.provider !== "none" ? { localProvider: config.provider === "ollama" ? "ollama" : "openai-compat" } : {}), ...(signal ? { signal } : {}), ...options.fetchImpl ? { fetchImpl: options.fetchImpl } : {} });
    if (response.status < 200 || response.status >= 300) throw new LLMRequestError(response.status === 429 ? "O provedor de IA atingiu o limite de uso. Aguarde e confira a cota." : `O provedor de IA recusou ou falhou na chamada (HTTP ${response.status}). Verifique chave, modelo e configuração.`);
    return JSON.parse(Buffer.from(response.body).toString()) as unknown;
  }
  return {
    id: config.provider,
    generateSpec: async (input, signal) => {
      if (config.provider === "none") return interpretLocalCommand(input.prompt, input.spec);
      const raw = await request(false, input, signal);
      const output = z.object({ choices: z.array(z.object({ message: z.object({ content: z.string() }) })) }).safeParse(raw);
      const ollama = z.object({ message: z.object({ content: z.string() }) }).safeParse(raw);
      const anthropic = z.object({ content: z.array(z.object({ type: z.string(), text: z.string().optional() })) }).safeParse(raw);
      const text = output.success ? output.data.choices[0]?.message.content : ollama.success ? ollama.data.message.content : anthropic.success ? anthropic.data.content.filter((item) => item.type === "text").map((item) => item.text ?? "").join("") : "";
      return JSON.parse(text ?? "");
    },
    test: async (signal) => { if (config.provider === "none") return { ok: true, message: "Modo Sem IA pronto, sem chamadas externas." }; await request(true, undefined, signal); return { ok: true, message: "O provedor respondeu à consulta de modelos." }; },
  };
}
export async function makeConversationPatch(db: AppDatabase, spec: SiteSpec, prompt: string, provider: LLMSettings["provider"], signal: AbortSignal, options: Options = {}) {
  const selected = provider === "none" ? null : configuredProvider(db, options);
  if (selected && selected.id !== provider) throw new Error("Salve a configuração desse provedor antes de usá-lo.");
  if (!selected) return { spec: applySitePatch(spec, interpretLocalCommand(prompt, spec)), note: "Comando aplicado pelo modo Sem IA." };
  let repair = "";
  for (let attempt = 0; attempt < 3; attempt++) {
    signal.throwIfAborted();
    try {
      const patch = authorizeModelPatch(spec, prompt, patchSchema.parse(await selected.generateSpec({ spec, prompt, ...(repair ? { repair } : {}) }, signal)));
      return { spec: applySitePatch(spec, patch), note: "Patch JSON validado e aplicado pelo provedor configurado." };
    } catch (error) {
      if (error instanceof LLMRequestError) throw error;
      if (error instanceof SafeFetchError) throw new Error(error.code === "timeout" ? "O provedor de IA demorou demais. Tente novamente; a versão anterior foi preservada." : `Falha de conexão com o provedor de IA (${error.code}). Confira se o serviço está disponível.`);
      signal.throwIfAborted(); repair = error instanceof z.ZodError ? "JSON fora do schema: use apenas os tipos e campos permitidos." : "A resposta não pôde ser validada ou aplicada.";
      if (error instanceof Error && /HTTP|chave|Autorize|modelo|provedor antes/.test(error.message)) throw error;
    }
  }
  try { return { spec: applySitePatch(spec, interpretLocalCommand(prompt, spec)), note: "A IA não retornou JSON válido após dois reparos. Usei o modo Sem IA para este comando." }; }
  catch { throw new Error("A IA não retornou um patch válido após dois reparos. Nada foi alterado. Tente novamente ou use um comando simples no modo Sem IA."); }
}
export async function availableModels(db: AppDatabase, signal: AbortSignal) {
  const config = readLLMSettings(db); if (config.provider !== "ollama") return [config.model].filter(Boolean);
  const response = await safeFetch(providerEndpoint(config, true), {}, { profile: "llm", maxRedirects: 0, localProvider: "ollama", signal });
  if (response.status !== 200) throw new Error("O Ollama não respondeu. Inicie-o neste computador.");
  return z.object({ models: z.array(z.object({ name: z.string() })).max(200) }).parse(JSON.parse(Buffer.from(response.body).toString())).models.map((item) => item.name);
}

