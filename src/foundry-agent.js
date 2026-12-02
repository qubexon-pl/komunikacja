"use strict";

// Microsoft Foundry prompt agents, called the way Podavo Clean calls podavo-moderator and podavo-clean-estimator
// (tidy/react/server/llm.ts askAgent): the agent lives in the Foundry project with its own model and instructions;
// the app sends one request through the Responses API and reads the JSON in its text answer. Each call is a fresh
// response: nothing is shared between travellers or requests.
//
//   POST {project}/openai/v1/responses  { agent_reference: { type: "agent_reference", name, version }, input }
//     (the project route: exactly the version set in the panel, used first when a version is set), and
//   POST {project}/agents/{name}/endpoint/protocols/openai/conversations?api-version=v1  { items: [message] }, then
//   POST {project}/agents/{name}/endpoint/protocols/openai/responses?api-version=v1  { conversation }  (as Foundry's sample)
//     (the agent's endpoint: its published version, used first when no version is set).
//   The agent endpoint falls back to the project route only on 404; the project route falls back on 401/403/404.
//
// The app's own rules and the JSON contract go with every request, ahead of the request in the user message, so the agent's
// instructions in Foundry may stay short (tone, language, house style): the app's contract always applies.
//
// Project and sign-in (Admin → AI → Agenci AI, or the environment, under VOYAGE_*, TIDY_* or the bare name):
//   FOUNDRY_PROJECT_ENDPOINT   https://{resource}.services.ai.azure.com/api/projects/{project}
//   FOUNDRY_TENANT_ID + FOUNDRY_CLIENT_ID + FOUNDRY_CLIENT_SECRET   a service principal (as in Clean), else
//   FOUNDRY_AGENT_API_KEY      a key of the Foundry resource (or the key saved in the panel), else
//   (none)                     the web app's managed identity, which needs "Azure AI User" on the project.

const PREFIXES = ["VOYAGE_", "TIDY_", ""];

class AgentHttpError extends Error {
  constructor(message, status) { super(message); this.name = "AgentHttpError"; this.status = status; }
}

// The JSON object in an agent's text answer (it may wrap it in a code fence or a sentence).
function parseJsonText(text) {
  const t = String(text).trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try { return JSON.parse(t); } catch {
    const a = t.indexOf("{"), b = t.lastIndexOf("}");
    if (a >= 0 && b > a) return JSON.parse(t.slice(a, b + 1));
    throw new Error("agent: the answer is not JSON");
  }
}
// The text of a Responses API answer.
function responseText(body) {
  if (typeof body?.output_text === "string" && body.output_text) return body.output_text;
  const parts = [];
  for (const item of Array.isArray(body?.output) ? body.output : [])
    for (const c of Array.isArray(item?.content) ? item.content : []) {
      if (c?.type === "output_text" && typeof c.text === "string") parts.push(c.text);
      else if (c?.type === "refusal") throw Object.assign(new Error("agent: refusal"), { refusal: true });
    }
  return parts.join("");
}
function responsesUrl(base, version) {
  const u = new URL(base);
  if (!/\/responses\/?$/.test(u.pathname)) u.pathname = `${u.pathname.replace(/\/+$/, "")}/responses`;
  if (!u.searchParams.has("api-version")) u.searchParams.set("api-version", version || "v1");
  return u.toString();
}

// project(): { endpoint, apiKey } from the panel (may be empty: then the environment).
function createFoundryAgents({ project = () => ({}), env = process.env, fetchSource = fetch, credential = null } = {}) {
  const get = (name) => { for (const p of PREFIXES) { const v = String(env[p + name] || "").trim(); if (v) return v; } return ""; };
  const endpoint = () => String(project().endpoint || get("FOUNDRY_PROJECT_ENDPOINT")).trim().replace(/\/+$/, "");
  const servicePrincipal = () => !!(get("FOUNDRY_TENANT_ID") && get("FOUNDRY_CLIENT_ID") && get("FOUNDRY_CLIENT_SECRET"));
  const apiKey = () => String(project().apiKey || get("FOUNDRY_AGENT_API_KEY")).trim();
  const auth = () => (servicePrincipal() ? "service-principal" : apiKey() ? "api-key" : "managed-identity");
  let tokenFor = null, tokenKind = "";
  async function headers() {
    const h = { "content-type": "application/json" };
    if (auth() === "api-key") { h["api-key"] = apiKey(); return h; }
    if (!tokenFor || tokenKind !== auth()) {
      const identity = require("@azure/identity");
      const cred = credential || (servicePrincipal()
        ? new identity.ClientSecretCredential(get("FOUNDRY_TENANT_ID"), get("FOUNDRY_CLIENT_ID"), get("FOUNDRY_CLIENT_SECRET"))
        : new identity.DefaultAzureCredential());
      tokenFor = identity.getBearerTokenProvider(cred, "https://ai.azure.com/.default");
      tokenKind = auth();
    }
    h.authorization = `Bearer ${await tokenFor()}`;
    return h;
  }

  // ask: { agent, version, name, system, user, schema, timeoutMs } → the parsed JSON answer.
  async function ask({ agent, version = "", name = "agent", system = "", user = "", schema = null, timeoutMs = 60000, maxOutputTokens = 0 }) {
    const project = endpoint();
    if (!project) throw new Error(`${name}: set the Foundry project endpoint (no model configured)`);
    if (!agent) throw new Error(`${name}: no agent configured`);
    const rules = `${system}${schema ? `\n\nAnswer with one JSON object only (no prose, no code fence) that follows this JSON schema:\n${JSON.stringify(schema)}` : ""}`;
    // One typed user message: the agent endpoint rejects input items without "type" (HTTP 400 "Invalid value: ''")
    // and may not accept developer or system messages next to the agent's own instructions.
    const message = `${rules ? `Rules of the app for this request (follow them):\n${rules}\n\nRequest:\n` : ""}${user}`;
    const input = [{ type: "message", role: "user", content: [{ type: "input_text", text: message }] }];
    const h = await headers();
    const post = (url, payload) => fetchSource(url, { method: "POST", headers: h, body: JSON.stringify(payload), signal: AbortSignal.timeout(timeoutMs) });
    // The agent's own endpoint serves the agent's published (default) version and ignores the version number;
    // the project route runs exactly the version set in the panel. So: a version set → the project route first.
    // The agent endpoint, exactly as Foundry's own sample (@azure/ai-projects getOpenAIClient({ agentName })):
    // a conversation with the user's message first, then a response in that conversation; the conversation is
    // deleted afterwards, so nothing is kept between travellers or requests.
    const agentBase = `${project}/agents/${encodeURIComponent(agent)}/endpoint/protocols/openai`;
    const at = (path) => `${agentBase}/${path}?api-version=v1`;
    // A response request with the card's output limit (Admin → AI → Agenci AI). The app never sends "reasoning";
    // the agent's own definition in Foundry does. When Foundry refuses a setting, ask once more with the limit
    // left out (max_output_tokens refused) or the agent's reasoning cleared (reasoning refused).
    async function respond(url, payload) {
      const limit = Number(maxOutputTokens) > 0 ? { max_output_tokens: Number(maxOutputTokens) } : {};
      const first = await post(url, { ...payload, ...limit });
      if (first.status !== 400) return first;
      const refused = await first.json().catch(() => null);
      const why = String(refused?.error?.message || "");
      const retry = /max_output_tokens/i.test(why) ? { ...payload } : /reasoning/i.test(why) ? { ...payload, ...limit, reasoning: null } : null;
      const again = retry ? await post(url, retry) : null;
      if (again?.ok) return again;
      const more = again ? await again.json().catch(() => null) : null;
      const note = /reasoning/i.test(why) ? " Aplikacja nie wysyła „reasoning”; to ustawienie pochodzi z definicji agenta w Foundry." : "";
      return { ok: false, status: 400, json: async () => ({ error: { message: `${why}${again ? ` (ponownie: HTTP ${again.status} ${String(more?.error?.message || "").slice(0, 120)})` : ""}.${note}` } }) };
    }
    async function viaConversation() {
      const c = await post(at("conversations"), { items: [{ type: "message", role: "user", content: message }] });
      if (!c.ok) return c;
      const conversation = await c.json().catch(() => null);
      if (!conversation?.id) return { ok: false, status: 502, json: async () => ({ error: { message: "the conversation has no id" } }) };
      try { return await respond(at("responses"), { conversation: conversation.id }); }
      finally { Promise.resolve(fetchSource(at(`conversations/${encodeURIComponent(conversation.id)}`), { method: "DELETE", headers: h, signal: AbortSignal.timeout(10000) })).catch(() => {}); }
    }
    const routes = [
      { via: "agent endpoint", go: viaConversation },
      { via: `project route${version ? `, v${version}` : ""}`, go: () => respond(`${project}/openai/v1/responses`, { agent_reference: { type: "agent_reference", name: agent, ...(version ? { version: String(version) } : {}) }, input }) },
    ];
    if (version) routes.reverse();
    let via = routes[0].via;
    let res = await routes[0].go();
    let first = "";
    // The agent endpoint is how Clean calls its agents (no extra role); the project route needs "agents/write"
    // (role Azure AI User). So: the agent endpoint falls back only when it does not exist (404); the project route
    // falls back to the agent endpoint when it is not allowed (401/403) or not found.
    const fallBack = version ? [401, 403, 404] : [404];
    if (fallBack.includes(res.status)) {
      const b = await res.json().catch(() => null);
      first = `${via}: HTTP ${res.status} ${b?.error?.message || ""}`.trim().slice(0, 160);
      via = routes[1].via;
      res = await routes[1].go();
    }
    const body = await res.json().catch(() => null);
    if (body?.error?.code === "content_filter" || body?.incomplete_details?.reason === "content_filter") throw Object.assign(new Error(`${name}: content filter`), { refusal: true });
    // The answer of the route that was tried last comes first (it is the one that matters), the other one after it.
    if (!res.ok) throw new AgentHttpError(`${name}: Foundry agent ${agent} (${via}): HTTP ${res.status} ${body?.error?.message || ""}`.trim() + (first ? ` [wcześniej ${first}]` : ""), res.status);
    if (body?.status === "incomplete" && body?.incomplete_details?.reason === "max_output_tokens") throw Object.assign(new Error(`${name}: Foundry agent ${agent}: odpowiedź ucięta przez limit ${maxOutputTokens} tokenów wyjściowych. Zwiększ „Limit tokenów odpowiedzi” w Agenci AI.`), { tooLong: true });
    if (body?.status === "failed") throw new Error(`${name}: Foundry agent failed ${body?.error?.message || ""}`.trim());
    const text = responseText(body);
    if (!text) throw new Error(`${name}: Foundry agent gave no text (status ${body?.status})`);
    return parseJsonText(text);
  }

  // For the admin page: what is set, never a secret.
  const status = () => ({ endpoint: endpoint(), fromPanel: !!project().endpoint, auth: auth(), hasPanelKey: !!project().apiKey,
    env: { FOUNDRY_PROJECT_ENDPOINT: !!get("FOUNDRY_PROJECT_ENDPOINT"), FOUNDRY_TENANT_ID: !!get("FOUNDRY_TENANT_ID"), FOUNDRY_CLIENT_ID: !!get("FOUNDRY_CLIENT_ID"), FOUNDRY_CLIENT_SECRET: !!get("FOUNDRY_CLIENT_SECRET") } });
  return { ask, status, configured: () => !!endpoint() };
}

module.exports = { AgentHttpError, createFoundryAgents, parseJsonText, responseText, responsesUrl };
