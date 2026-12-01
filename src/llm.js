"use strict";

// The model Podavo Voyage talks to for free-text features (the "Zapytaj" box of the city exploration plan).
// The same setup as Podavo Clean (tidy/react/server/llm.ts): one configuration, one client, a strict JSON answer.
// Every setting is read under its VOYAGE_* name first, then under the TIDY_* name Clean uses, so the App Service
// settings of Clean can be copied as they are.
//
//   Microsoft Foundry, Claude (preferred: billed to the Azure subscription, no key needed):
//     *_FOUNDRY_RESOURCE    name of the Foundry resource (…/{resource}.services.ai.azure.com), or
//     *_FOUNDRY_BASE_URL    the full endpoint, e.g. https://{resource}.services.ai.azure.com/anthropic/
//     *_FOUNDRY_DEPLOYMENT  the Claude deployment (default claude-opus-5-5)
//     *_FOUNDRY_API_KEY     optional; empty = the app's managed identity ("Cognitive Services User" role)
//   Azure OpenAI, when no Foundry setting is present:
//     *_AZURE_OPENAI_ENDPOINT, *_AZURE_OPENAI_DEPLOYMENT (required), *_AZURE_OPENAI_API_KEY (optional, else managed identity)
//   OpenAI API: *_OPENAI_API_KEY, *_OPENAI_MODEL (required)
//   Claude API: *_ANTHROPIC_API_KEY or ANTHROPIC_API_KEY (the key the AI sightseeing plan already uses)
//   None: the feature reports itself as off and the rest of the app works as before.
//
// settings (src/llm-settings.js): what an administrator chose in /admin → AI. When it gives an environment, that one
// replaces the real one for every setting below; null keeps the real one. Effort and timeout come from it too.

const PREFIXES = ["VOYAGE_", "TIDY_"];

function createLlm({ env: realEnv = process.env, fetchSource = fetch, anthropic = null, settings = null } = {}) {
  // The panel's environment, when it has one; a change of it drops the clients made for the previous one.
  let env = realEnv;
  let envKey = "";
  const sync = () => {
    const panel = settings?.env?.() || null;
    const next = panel ? JSON.stringify(panel) : "";
    if (next !== envKey) { envKey = next; env = panel || realEnv; if (!anthropic) client = null; azureToken = null; }
  };
  const get = (name) => {
    sync();
    for (const p of PREFIXES) { const v = String(env[p + name] || "").trim(); if (v) return v; }
    return "";
  };
  const tuned = (ask) => {
    const s = settings?.current?.();
    if (!s || s.provider === "auto") return ask;
    return { ...ask, effort: s.effort || ask.effort, timeoutMs: Math.max(ask.timeoutMs || 0, (s.timeoutSec || 60) * 1000) };
  };
  const foundry = () => !!(get("FOUNDRY_RESOURCE") || get("FOUNDRY_BASE_URL"));
  const azure = () => !foundry() && !!get("AZURE_OPENAI_ENDPOINT");
  const openai = () => !foundry() && !azure() && !!get("OPENAI_API_KEY");
  const claudeKey = () => get("ANTHROPIC_API_KEY") || String(env.ANTHROPIC_API_KEY || "").trim();
  const provider = () => (foundry() ? "foundry" : azure() ? "azure-openai" : openai() ? "openai" : claudeKey() ? "claude" : "none");
  const model = () => ({ foundry: get("FOUNDRY_DEPLOYMENT") || "claude-opus-5-5", "azure-openai": get("AZURE_OPENAI_DEPLOYMENT"), openai: get("OPENAI_MODEL") }[provider()] ?? (env.AI_ASK_MODEL || "claude-opus-5-5"));

  let client = anthropic;
  function claudeClient() {
    if (client) return client;
    const common = { timeout: 60000, maxRetries: 1 };
    if (foundry()) {
      const { AnthropicFoundry } = require("@anthropic-ai/foundry-sdk");
      const key = get("FOUNDRY_API_KEY");
      let auth = { apiKey: key };
      if (!key) {
        const { DefaultAzureCredential, getBearerTokenProvider } = require("@azure/identity");
        auth = { azureADTokenProvider: getBearerTokenProvider(new DefaultAzureCredential(), "https://ai.azure.com/.default") };
      }
      client = new AnthropicFoundry({ ...common, ...(get("FOUNDRY_BASE_URL") ? { baseURL: get("FOUNDRY_BASE_URL") } : { resource: get("FOUNDRY_RESOURCE") }), ...auth });
    } else {
      const { default: Anthropic } = require("@anthropic-ai/sdk");
      client = new Anthropic({ ...common, apiKey: claudeKey() });
    }
    return client;
  }

  async function askClaude(ask) {
    const request = {
      model: model(),
      max_tokens: ask.maxTokens || 2048,
      system: ask.system,
      output_config: { effort: ask.effort || "low", format: { type: "json_schema", schema: ask.schema } },
      messages: [{ role: "user", content: ask.user }],
    };
    const options = { timeout: ask.timeoutMs || 60000 };
    // Fallback to another model on a refusal exists only on the Claude API, not on Foundry.
    const c = claudeClient();
    const response = foundry()
      ? await c.messages.create(request, options)
      : await c.beta.messages.create({ ...request, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" }, options);
    if (response.stop_reason === "refusal") throw refusal(ask.name);
    const out = (response.content || []).find((b) => b.type === "text");
    if (!out) throw new Error(`${ask.name}: no text (stop_reason ${response.stop_reason})`);
    return JSON.parse(out.text);
  }

  let azureToken = null;
  // URL and headers of the chat completions endpoint (Azure OpenAI or the OpenAI API).
  async function openaiTarget() {
    const headers = { "content-type": "application/json" };
    let url;
    if (provider() === "azure-openai") {
      let base = get("AZURE_OPENAI_ENDPOINT").replace(/\/+$/, "");
      if (!/\/openai\/v1$/.test(base)) base = base.replace(/\/openai$/, "") + "/openai/v1";
      url = `${base}/chat/completions`;
      const key = get("AZURE_OPENAI_API_KEY");
      if (key) headers["api-key"] = key;
      else {
        if (!azureToken) {
          const { DefaultAzureCredential, getBearerTokenProvider } = require("@azure/identity");
          azureToken = getBearerTokenProvider(new DefaultAzureCredential(), "https://cognitiveservices.azure.com/.default");
        }
        headers.authorization = `Bearer ${await azureToken()}`;
      }
    } else {
      url = `${(get("OPENAI_BASE_URL") || "https://api.openai.com/v1").replace(/\/+$/, "")}/chat/completions`;
      headers.authorization = `Bearer ${get("OPENAI_API_KEY")}`;
    }
    return { url, headers };
  }
  async function askOpenAI(ask) {
    const { url, headers } = await openaiTarget();
    if (!model()) throw new Error(`${ask.name}: set the model or deployment name`);
    const res = await fetchSource(url, {
      method: "POST", headers, signal: AbortSignal.timeout(ask.timeoutMs || 60000),
      body: JSON.stringify({
        model: model(),
        max_completion_tokens: (ask.maxTokens || 2048) * 2, // reasoning models spend part of it on reasoning
        messages: [{ role: "system", content: ask.system }, { role: "user", content: ask.user }],
        response_format: { type: "json_schema", json_schema: { name: ask.name, strict: true, schema: ask.schema } },
      }),
    });
    const body = await res.json().catch(() => null);
    if (res.status === 400 && body?.error?.code === "content_filter") throw refusal(ask.name);
    if (!res.ok) throw new Error(`${ask.name}: HTTP ${res.status} ${body?.error?.message || ""}`.trim());
    const choice = body?.choices?.[0];
    if (choice?.message?.refusal || choice?.finish_reason === "content_filter") throw refusal(ask.name);
    if (typeof choice?.message?.content !== "string") throw new Error(`${ask.name}: no text`);
    return JSON.parse(choice.message.content);
  }

  /* An agent: the model calls the given tools (each { name, description, schema, run(input) }) as many times as it
     needs, up to maxSteps rounds, then answers with JSON that follows ask.schema. Tool results go back as JSON;
     a tool that throws answers { error } so the model can try something else. Every call is logged in trace.
     Works with Claude (Claude API or Microsoft Foundry) and with OpenAI-style chat completions. */
  async function runAgent(ask) {
    const p = provider();
    if (p === "none") throw new Error(`${ask.name}: no model configured`);
    const tools = ask.tools || [], byName = new Map(tools.map((t) => [t.name, t]));
    const maxSteps = ask.maxSteps || 8, trace = [];
    async function call(name, input) {
      const tool = byName.get(name);
      const started = Date.now();
      let out;
      try {
        if (!tool) throw new Error(`unknown tool ${name}`);
        out = await tool.run(input && typeof input === "object" ? input : {});
      } catch (error) {
        out = { error: String(error?.message || error).slice(0, 300) };
      }
      trace.push({ tool: name, ms: Date.now() - started, ...(out?.error ? { error: out.error } : {}) });
      return JSON.stringify(out ?? null).slice(0, ask.toolResultMax || 24000);
    }
    const finish = "You have used all the tool calls you may make. Do not call any more tools: give the final answer now, from what you already know.";

    if (p === "azure-openai" || p === "openai") {
      const { url, headers } = await openaiTarget();
      if (!model()) throw new Error(`${ask.name}: set the model or deployment name`);
      const messages = [{ role: "system", content: ask.system }, { role: "user", content: ask.user }];
      const fns = tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.schema, strict: true } }));
      for (let step = 0; ; step += 1) {
        const last = step >= maxSteps;
        if (last) messages.push({ role: "user", content: finish });
        const res = await fetchSource(url, {
          method: "POST", headers, signal: AbortSignal.timeout(ask.timeoutMs || 90000),
          body: JSON.stringify({
            model: model(), max_completion_tokens: (ask.maxTokens || 8000) * 2, messages,
            ...(fns.length ? { tools: fns, tool_choice: last ? "none" : "auto" } : {}),
            response_format: { type: "json_schema", json_schema: { name: ask.name, strict: true, schema: ask.schema } },
          }),
        });
        const body = await res.json().catch(() => null);
        if (res.status === 400 && body?.error?.code === "content_filter") throw refusal(ask.name);
        if (!res.ok) throw new Error(`${ask.name}: HTTP ${res.status} ${body?.error?.message || ""}`.trim());
        const choice = body?.choices?.[0], msg = choice?.message;
        if (msg?.refusal || choice?.finish_reason === "content_filter") throw refusal(ask.name);
        const calls = Array.isArray(msg?.tool_calls) ? msg.tool_calls : [];
        if (calls.length && !last) {
          messages.push(msg);
          const outs = await Promise.all(calls.map((c) => { let input = {}; try { input = JSON.parse(c.function?.arguments || "{}"); } catch {} return call(c.function?.name, input); }));
          calls.forEach((c, i) => messages.push({ role: "tool", tool_call_id: c.id, content: outs[i] }));
          continue;
        }
        if (typeof msg?.content !== "string") throw new Error(`${ask.name}: no text`);
        return { result: JSON.parse(msg.content), trace, steps: step + 1 };
      }
    }

    const c = claudeClient();
    const messages = [{ role: "user", content: ask.user }];
    const defs = tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.schema, strict: true }));
    for (let step = 0; ; step += 1) {
      const last = step >= maxSteps;
      if (last) messages.push({ role: "user", content: finish });
      const request = {
        model: model(),
        max_tokens: ask.maxTokens || 16000,
        system: ask.system,
        tools: defs,
        tool_choice: { type: last ? "none" : "auto" },
        output_config: { effort: ask.effort || "medium", format: { type: "json_schema", schema: ask.schema } },
        messages,
      };
      const options = { timeout: ask.timeoutMs || 120000 };
      const response = foundry()
        ? await c.messages.create(request, options)
        : await c.beta.messages.create({ ...request, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" }, options);
      if (response.stop_reason === "refusal") throw refusal(ask.name);
      if (response.stop_reason === "max_tokens") throw Object.assign(new Error(`${ask.name}: answer too long`), { tooLong: true });
      const uses = (response.content || []).filter((b) => b.type === "tool_use");
      if (response.stop_reason === "tool_use" && uses.length && !last) {
        messages.push({ role: "assistant", content: response.content });
        const outs = await Promise.all(uses.map((u) => call(u.name, u.input)));
        messages.push({ role: "user", content: uses.map((u, i) => ({ type: "tool_result", tool_use_id: u.id, content: outs[i] })) });
        continue;
      }
      const out = (response.content || []).filter((b) => b.type === "text").map((b) => b.text).join("");
      if (!out) throw new Error(`${ask.name}: no text (stop_reason ${response.stop_reason})`);
      return { result: JSON.parse(out), trace, steps: step + 1, model: response.model || model() };
    }
  }

  // Asks the model and parses its JSON answer. A refusal throws an error with .refusal = true.
  async function askJson(input) {
    const ask = tuned(input);
    const p = provider();
    if (p === "none") throw new Error(`${ask.name}: no model configured`);
    return p === "azure-openai" || p === "openai" ? askOpenAI(ask) : askClaude(ask);
  }
  const label = () => ({ foundry: "Microsoft Foundry (Claude)", "azure-openai": "Azure OpenAI", openai: "OpenAI API", claude: "Claude API", none: "—" })[provider()];
  return { askJson, runAgent, provider, model, enabled: () => provider() !== "none", label };
}
const refusal = (name) => Object.assign(new Error(`${name}: refusal`), { refusal: true });

module.exports = { createLlm };
