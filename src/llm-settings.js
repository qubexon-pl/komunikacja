"use strict";

// The model connection set in /admin → AI (dbo.AppSetting 'llm'). "Automatycznie" keeps the App Service settings
// (VOYAGE_* / TIDY_*, see src/llm.js); any other choice replaces them for every AI feature of Voyage (the "Zapytaj"
// box, the day planner, and the sightseeing AI agent), and "Wyłączone" turns them off. The key is stored but never
// sent back to the browser: an administrator can replace it or clear it, not read it.
const { PlanError } = require("./plans");

const PROVIDERS = ["auto", "foundry", "azure-openai", "openai", "claude", "off"];
const LABELS = { auto: "Automatycznie (ustawienia serwera)", foundry: "Microsoft Foundry (Claude)", "azure-openai": "Azure OpenAI", openai: "OpenAI API", claude: "Claude API", off: "Wyłączone" };
const DEFAULT_LLM = Object.freeze({ provider: "auto", endpoint: "", model: "", apiKey: "", effort: "low", timeoutSec: 60 });
const EFFORTS = ["low", "medium", "high"];

function normalizeLlm(input, previous = DEFAULT_LLM) {
  const o = input && typeof input === "object" ? input : {};
  const provider = PROVIDERS.includes(o.provider) ? o.provider : "auto";
  const endpoint = typeof o.endpoint === "string" ? o.endpoint.trim().slice(0, 300) : "";
  if (endpoint && /^https?:/i.test(endpoint)) {
    let url;
    try { url = new URL(endpoint); } catch { url = null; }
    if (!url || url.protocol !== "https:") throw new PlanError("Adres modelu musi zaczynać się od https://.");
  } else if (endpoint && !/^[a-z0-9][a-z0-9-]{1,62}$/i.test(endpoint)) throw new PlanError("Podaj adres https:// albo samą nazwę zasobu Foundry.");
  const model = typeof o.model === "string" ? o.model.trim().slice(0, 100) : "";
  if (model && !/^[\w.:/-]+$/.test(model)) throw new PlanError("Nazwa modelu lub wdrożenia ma nieprawidłowe znaki.");
  const key = typeof o.apiKey === "string" ? o.apiKey.trim() : "";
  if (key.length > 300 || /\s/.test(key)) throw new PlanError("Klucz API ma nieprawidłowy format.");
  const timeoutSec = Number(o.timeoutSec ?? DEFAULT_LLM.timeoutSec);
  if (!Number.isInteger(timeoutSec) || timeoutSec < 10 || timeoutSec > 300) throw new PlanError("Limit czasu: od 10 do 300 sekund.");
  const out = {
    provider, endpoint, model,
    apiKey: o.apiKeyClear === true ? "" : key || previous.apiKey || "",
    effort: EFFORTS.includes(o.effort) ? o.effort : DEFAULT_LLM.effort,
    timeoutSec,
  };
  if (provider === "azure-openai" && (!endpoint || !model)) throw new PlanError("Azure OpenAI: podaj adres zasobu i nazwę wdrożenia.");
  if (provider === "foundry" && !endpoint) throw new PlanError("Microsoft Foundry: podaj nazwę zasobu albo jego adres.");
  if (provider === "openai" && (!out.apiKey || !model)) throw new PlanError("OpenAI API: podaj klucz i model.");
  if (provider === "claude" && !out.apiKey) throw new PlanError("Claude API: podaj klucz API.");
  return out;
}

// The panel's choice as the environment src/llm.js reads; null = use the real environment.
function llmEnv(s) {
  if (!s || s.provider === "auto") return null;
  const e = {};
  if (s.provider === "foundry") {
    if (/^https:/i.test(s.endpoint)) e.VOYAGE_FOUNDRY_BASE_URL = s.endpoint; else e.VOYAGE_FOUNDRY_RESOURCE = s.endpoint;
    if (s.model) e.VOYAGE_FOUNDRY_DEPLOYMENT = s.model;
    if (s.apiKey) e.VOYAGE_FOUNDRY_API_KEY = s.apiKey;
  } else if (s.provider === "azure-openai") {
    Object.assign(e, { VOYAGE_AZURE_OPENAI_ENDPOINT: s.endpoint, VOYAGE_AZURE_OPENAI_DEPLOYMENT: s.model });
    if (s.apiKey) e.VOYAGE_AZURE_OPENAI_API_KEY = s.apiKey;
  } else if (s.provider === "openai") {
    Object.assign(e, { VOYAGE_OPENAI_API_KEY: s.apiKey, VOYAGE_OPENAI_MODEL: s.model });
    if (s.endpoint) e.VOYAGE_OPENAI_BASE_URL = s.endpoint;
  } else if (s.provider === "claude") {
    e.VOYAGE_ANTHROPIC_API_KEY = s.apiKey;
    if (s.model) e.AI_ASK_MODEL = s.model;
  }
  return e;
}

// read/save as in src/admin.js. current() is synchronous (src/llm.js asks it on every call); it is refreshed every
// minute and at once after a save, so all instances follow the panel within a minute.
function createLlmSettings({ read, save, refreshMs = 60000 } = {}) {
  let value = { ...DEFAULT_LLM };
  let meta = { updatedAt: null, updatedBy: null };
  async function refresh() {
    try {
      const row = await read("llm");
      const stored = row ? JSON.parse(row.value) : null;
      value = stored?.llm ? { ...DEFAULT_LLM, ...stored.llm } : { ...DEFAULT_LLM };
      meta = { updatedAt: row?.updatedAt ? new Date(row.updatedAt).toISOString() : null, updatedBy: stored?.updatedBy || null };
    } catch (error) { console.warn("LLM settings not readable:", error.message); }
    return value;
  }
  let timer = null;
  function start() {
    refresh();
    timer = setInterval(refresh, refreshMs);
    timer.unref?.();
  }
  async function set(input, user) {
    const next = normalizeLlm(input, value);
    await save("llm", JSON.stringify({ llm: next, updatedBy: String(user?.displayName || user?.email || "") }));
    value = next;
    meta = { updatedAt: new Date().toISOString(), updatedBy: String(user?.displayName || user?.email || "") };
    return view();
  }
  // What the panel sees: everything except the key.
  function view() {
    const { apiKey, ...rest } = value;
    return { ...rest, hasApiKey: Boolean(apiKey), ...meta };
  }
  return { current: () => value, env: () => llmEnv(value), refresh, start, stop: () => clearInterval(timer), set, view };
}

module.exports = { DEFAULT_LLM, LABELS, PROVIDERS, createLlmSettings, llmEnv, normalizeLlm };
