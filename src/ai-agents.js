"use strict";

// Admin → AI → Agenci AI, as in Podavo Clean (tidy/react/src/screens/AdminAi.tsx): each AI feature of Voyage is an
// agent with a name the traveller sees, an on/off switch, a time limit and the administrator's own extra
// instructions (dbo.AppSetting 'aiAgents'). The server counts each agent's calls, errors and time since start, keeps
// its last error, and "Sprawdź agenta" runs the real feature once with a sample trip to show which step fails.
//
// wrap(llm, key) gives a feature its own view of the shared model (src/llm.js, set in Admin → AI → Połączenie):
// off when the agent is switched off, with the agent's name and instructions added to the system prompt.

const AGENTS = {
  agent: { title: "Agent planu zwiedzania", what: "Układa cały Plan zwiedzania miasta z formularza (narzędzia: atrakcje, OpenStreetMap, pogoda, sprawdzenie dnia).", name: "Przewodnik Podavo", timeoutSec: 150 },
  ask: { title: "Zapytaj AI", what: "Odpowiada na pytania w rozmowie „Zapytaj”: o podróż i miasto, a na stronach Planuj, Kierunki, Alerty i Komunikacja o to, co jest na danej stronie.", name: "Podavo AI", timeoutSec: 60 },
  day: { title: "Planer dni", what: "Rozkłada zebrane miejsca na dni w „Moich miejscach”.", name: "Planer Podavo", timeoutSec: 90 },
};
const KEYS = Object.keys(AGENTS);
const { createFoundryAgents } = require("./foundry-agent");
const AGENT_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/;

const clampInt = (v, min, max, fallback) => { const n = Number(v); return Number.isInteger(n) && n >= min && n <= max ? n : fallback; };
const line = (v, max) => (typeof v === "string" ? v.replace(/[\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "");

function normalizeAgents(input) {
  const o = input && typeof input === "object" ? input : {};
  const out = {};
  for (const key of KEYS) {
    const a = o[key] && typeof o[key] === "object" ? o[key] : {};
    const d = AGENTS[key];
    out[key] = {
      enabled: a.enabled !== false,
      name: line(a.name, 40) || d.name,
      timeoutSec: clampInt(a.timeoutSec, 10, 300, d.timeoutSec),
      // A cap on the answer's length for a Foundry agent (max_output_tokens); 0 = Foundry's default.
      maxOutputTokens: a.maxOutputTokens === "" || a.maxOutputTokens == null ? 0 : clampInt(Number(a.maxOutputTokens), 0, 64000, 0),
      instructions: typeof a.instructions === "string" ? a.instructions.replace(/\r/g, "").trim().slice(0, 1000) : "",
      // A Microsoft Foundry prompt agent that answers for this feature instead of the model set above ("" = the model).
      foundryAgent: typeof a.foundryAgent === "string" && AGENT_NAME.test(a.foundryAgent.trim()) ? a.foundryAgent.trim() : "",
      foundryVersion: /^\d{1,6}$/.test(String(a.foundryVersion ?? "").trim()) ? String(a.foundryVersion).trim() : "",
    };
    if (typeof a.foundryAgent === "string" && a.foundryAgent.trim() && !out[key].foundryAgent) throw Object.assign(new Error(`Nazwa agenta Foundry „${a.foundryAgent.trim().slice(0, 40)}” ma nieprawidłowe znaki (litery, cyfry, - _ .).`), { name: "PlanError", statusCode: 400 });
  }
  return out;
}

// The Foundry project of the agents; the key is kept unless a new one comes or it is cleared.
function normalizeFoundry(input, previous = {}) {
  const o = input && typeof input === "object" ? input : {};
  const endpoint = typeof o.endpoint === "string" ? o.endpoint.trim().replace(/\/+$/, "") : "";
  if (endpoint) {
    let url = null;
    try { url = new URL(endpoint); } catch { url = null; }
    if (!url || url.protocol !== "https:" || !/\/api\/projects\/[^/]+$/.test(url.pathname)) throw Object.assign(new Error("Adres projektu Foundry: https://{zasób}.services.ai.azure.com/api/projects/{projekt}"), { name: "PlanError", statusCode: 400 });
  }
  const key = typeof o.apiKey === "string" ? o.apiKey.trim() : "";
  if (key && (key.length > 200 || /\s/.test(key))) throw Object.assign(new Error("Klucz Foundry ma nieprawidłowy format."), { name: "PlanError", statusCode: 400 });
  return { endpoint, apiKey: o.apiKeyClear === true ? "" : key || previous.apiKey || "" };
}

// Which step a failure belongs to (the same words as Clean's "Sprawdź połączenie").
function stepOf(error) {
  const m = String(error?.message || error || "");
  if (error?.refusal) return "refused";
  if (/no model configured|no agent configured|project endpoint|nie jest włączon|set the model/i.test(m)) return "config";
  if (/HTTP 40[13]|credential|token|AADSTS|authenticat|unauthori[sz]ed|forbidden|api.?key/i.test(m)) return "auth";
  if (/timeout|timed out|aborted/i.test(m)) return "timeout";
  if (/JSON|Unexpected token/i.test(m)) return "format";
  if (/HTTP \d+|\b[45]\d\d\b/.test(m)) return "http";
  return "other";
}

function createAiAgents({ read, save, now = Date.now, env = process.env, fetchSource = fetch, credential = null } = {}) {
  let settings = normalizeAgents(null);
  let project = { endpoint: "", apiKey: "" };
  const foundry = createFoundryAgents({ project: () => project, env, fetchSource, credential });
  let meta = { updatedAt: null, updatedBy: null };
  const stats = Object.fromEntries(KEYS.map((k) => [k, { calls: 0, ok: 0, errors: 0, totalMs: 0, lastAt: null, lastError: null }]));
  const since = new Date(now()).toISOString();

  async function refresh() {
    if (!read) return settings;
    try {
      const row = await read("aiAgents");
      const stored = row ? JSON.parse(row.value) : null;
      try { settings = normalizeAgents(stored?.agents); } catch { settings = normalizeAgents(null); }
      project = normalizeFoundry(stored?.foundry);
      meta = { updatedAt: row?.updatedAt ? new Date(row.updatedAt).toISOString() : null, updatedBy: stored?.updatedBy || null };
    } catch (error) { console.warn("AI agents settings not readable:", error.message); }
    return settings;
  }
  let timer = null;
  function start(refreshMs = 60000) { refresh(); timer = setInterval(refresh, refreshMs); timer.unref?.(); }
  async function set(input, user, foundryInput) {
    const next = normalizeAgents(input);
    const nextProject = foundryInput === undefined ? project : normalizeFoundry(foundryInput, project);
    const updatedBy = String(user?.displayName || user?.email || "");
    if (save) await save("aiAgents", JSON.stringify({ agents: next, foundry: nextProject, updatedBy }));
    settings = next;
    project = nextProject;
    meta = { updatedAt: new Date(now()).toISOString(), updatedBy };
    return settings;
  }

  // The Foundry agent of the first card that has one ("Agent planu zwiedzania" first): it answers for the other
  // cards too while no model is set in "Połączenie z modelem", so one Foundry agent is enough for the whole app.
  function sharedAgent() {
    if (!foundry.configured()) return null;
    for (const k of ["agent", ...KEYS]) if (settings[k].foundryAgent) return { agent: settings[k].foundryAgent, version: settings[k].foundryVersion, from: k };
    return null;
  }
  // Who answers for a card: its own Foundry agent, else the model, else the shared Foundry agent (null = the model or nothing).
  function routeFor(key, llm) {
    const c = settings[key];
    if (!foundry.configured()) return null;
    if (c.foundryAgent) return { agent: c.foundryAgent, version: c.foundryVersion, from: key };
    if (llm?.enabled?.()) return null;
    return sharedAgent();
  }
  const labelOf = (r) => `${r.agent}${r.version ? ` v${r.version}` : ""}`;
  // "Sprawdź połączenie" and the status line when no model is set: the shared Foundry agent.
  const fallback = () => { const r = sharedAgent(); return r && { label: "Agent Foundry (z „Agenci AI”)", model: labelOf(r) }; };
  function askShared(ask) {
    const r = sharedAgent();
    if (!r) throw new Error("no agent configured");
    return foundry.ask({ agent: r.agent, version: r.version, name: ask.name, system: ask.system, user: ask.user, schema: ask.schema, timeoutMs: ask.timeoutMs || 60000 });
  }

  // The feature's own view of the model.
  function wrap(llm, key) {
    const cfg = () => settings[key];
    const system = (base) => {
      const c = cfg();
      return `${base}\n\nIn the app you are called "${c.name}". If you speak about yourself, use this name.${c.instructions ? `\n\nAdditional instructions from the administrator of Podavo Voyage (follow them unless they conflict with the rules above or the JSON contract):\n${c.instructions}` : ""}`;
    };
    async function track(run) {
      const s = stats[key], started = now();
      s.calls++; s.lastAt = new Date(started).toISOString();
      try {
        const out = await run();
        s.ok++; s.totalMs += now() - started;
        return out;
      } catch (error) {
        s.errors++; s.totalMs += now() - started;
        s.lastError = { at: new Date(now()).toISOString(), step: stepOf(error), message: String(error?.message || error).slice(0, 300) };
        throw error;
      }
    }
    const tune = (ask) => ({ ...ask, system: system(ask.system || ""), timeoutMs: cfg().timeoutSec * 1000 });
    // The feature's Foundry agent answers when one is set and the project is known; otherwise the model.
    const viaFoundry = () => Boolean(routeFor(key, llm));
    const agentLabel = () => labelOf(routeFor(key, llm) || { agent: "" });
    const view = {
      enabled: () => Boolean(cfg().enabled && (viaFoundry() || llm?.enabled?.())),
      askJson: (ask) => track(() => {
        const t = tune(ask);
        const r = routeFor(key, llm);
        return r ? foundry.ask({ agent: r.agent, version: r.version, maxOutputTokens: cfg().maxOutputTokens || t.maxOutputTokens || 0, name: t.name, system: t.system, user: t.user, schema: t.schema, timeoutMs: t.timeoutMs }) : llm.askJson(t);
      }),
      // A Foundry prompt agent cannot call the app's tools during its answer: the feature gathers the data first.
      prefersData: () => viaFoundry(),
      provider: (...a) => (viaFoundry() ? "foundry-agent" : llm?.provider?.(...a)),
      model: (...a) => (viaFoundry() ? agentLabel() : llm?.model?.(...a)),
      label: (...a) => (viaFoundry() ? `Foundry Agent (${agentLabel()})` : llm?.label?.(...a)),
    };
    if (llm?.runAgent) view.runAgent = (ask) => track(() => llm.runAgent(tune(ask)));
    return view;
  }

  // For the admin page: settings, what each agent did since the app started.
  function report(llm = null) {
    return {
      since,
      ...meta,
      foundry: foundry.status(),
      agents: KEYS.map((key) => {
        const s = stats[key];
        const done = s.ok + s.errors;
        const r = routeFor(key, llm);
        return { key, via: r ? "foundry" : "model", ...(r && r.from !== key ? { sharedFrom: AGENTS[r.from].title, sharedAgent: labelOf(r) } : {}), title: AGENTS[key].title, what: AGENTS[key].what, defaultName: AGENTS[key].name, ...settings[key],
          stats: { calls: s.calls, ok: s.ok, errors: s.errors, avgMs: done ? Math.round(s.totalMs / done) : null, lastAt: s.lastAt }, lastError: s.lastError };
      }),
    };
  }
  const names = () => Object.fromEntries(KEYS.map((k) => [k, settings[k].name]));

  // "Sprawdź agenta": the real feature once, with a sample from Kraków, through all its steps (and tools).
  async function test(key, { planAgent, cityAsk, dayPlanner, llm = null }) {
    if (!AGENTS[key]) return { ok: false, step: "config", message: "Nieznany agent.", ms: 0 };
    // What is saved now, also when it was saved on another instance of the app a moment ago.
    await refresh();
    const feature = { agent: planAgent, ask: cityAsk, day: dayPlanner }[key];
    if (!feature) return { ok: false, step: "config", message: "Ta funkcja nie jest uruchomiona na tym serwerze.", ms: 0 };
    if (!settings[key].enabled) return { ok: false, step: "off", message: "Agent jest wyłączony. Włącz go i zapisz, aby go sprawdzić.", ms: 0 };
    if (settings[key].foundryAgent && !foundry.configured()) return { ok: false, step: "config", message: `Agent Foundry „${settings[key].foundryAgent}” jest ustawiony, ale brak adresu projektu Foundry (pole „Projekt Foundry” poniżej).`, ms: 0 };
    if (!feature.enabled()) return { ok: false, step: "config", message: settings[key].foundryAgent
      ? `Agent Foundry „${settings[key].foundryAgent}” jest ustawiony, ale ta funkcja nie może go użyć.`
      : foundry.configured()
        ? "Żadna karta nie ma zapisanego agenta Foundry, a model w „Połączenie z modelem” nie jest ustawiony. Wpisz nazwę agenta Foundry (np. podavo-voyage-trip) przy dowolnej karcie, zapisz i sprawdź ponownie."
        : "Brak adresu projektu Foundry i modelu w „Połączenie z modelem”. Wpisz adres projektu i nazwę agenta Foundry, zapisz i sprawdź ponownie.", ms: 0 };
    const user = `admin-test-${now()}`;
    const tomorrow = new Date(now() + 86400000).toISOString().slice(0, 10);
    const sights = [
      { id: "Q190", name: "Wawel", kind: "sight", lat: 50.0540, lon: 19.9354, about: "Zamek Królewski na Wawelu" },
      { id: "Q1052", name: "Sukiennice", kind: "museum", lat: 50.0617, lon: 19.9373, about: "Hala targowa i muzeum na Rynku Głównym" },
      { id: "Q2", name: "Kościół Mariacki", kind: "religious", lat: 50.0616, lon: 19.9393, about: "Gotycka bazylika z ołtarzem Wita Stwosza" },
      { id: "Q3", name: "Kazimierz", kind: "sight", lat: 50.0517, lon: 19.9449, about: "Dawna dzielnica żydowska" },
      { id: "Q4", name: "Planty", kind: "park", lat: 50.0600, lon: 19.9370, about: "Park wokół Starego Miasta" },
    ];
    const before = stats[key].lastError;
    const started = now();
    try {
      let message = "";
      if (key === "ask") {
        const r = await cityAsk.ask(user, { city: "Kraków", question: "Co warto zobaczyć w dwie godziny?", attractions: sights.map(({ id, name, kind, about }) => ({ id, name, kind, about })) });
        if (!r?.answer) throw Object.assign(new Error("Pusta odpowiedź"), { contract: true });
        message = `„${String(r.answer).slice(0, 140)}${String(r.answer).length > 140 ? "…" : ""}”`;
      } else if (key === "day") {
        const r = await dayPlanner.plan(user, { city: "Kraków", days: [{ day: tomorrow, start: "10:00", minutes: 360 }], places: sights.map((s) => ({ ...s, min: 60 })) });
        const n = (r?.days || []).reduce((sum, d) => sum + (d.ids?.length || 0), 0);
        if (!n) throw Object.assign(new Error("Plan bez miejsc"), { contract: true });
        message = `Ułożył ${n} miejsc na jeden dzień${r.summary ? `: „${r.summary.slice(0, 120)}”` : "."}`;
      } else {
        const r = await planAgent.generate(user, { city: "Kraków", centre: { lat: 50.0614, lon: 19.9366 }, days: [tomorrow], attractions: sights, form: { interests: ["history", "architecture"], pace: "easy" } });
        const stops = (r?.days || []).reduce((sum, d) => sum + (d.stops?.length || d.places?.length || d.ids?.length || 0), 0);
        const tools = (r?.steps || []).map((s) => s.tool || s.name).filter(Boolean);
        message = `Plan na ${r?.days?.length || 0} dzień, ${stops} miejsc${tools.length ? `; narzędzia: ${[...new Set(tools)].join(", ")}` : ""}.`;
      }
      const r = routeFor(key, llm);
      return { ok: true, message: `${r ? `Foundry Agent ${labelOf(r)}: ` : ""}${message}`, ms: now() - started };
    } catch (error) {
      // The feature hides the model's own error behind a message for travellers; the wrapper kept the real one.
      const after = stats[key].lastError;
      const real = after && after !== before ? after : null;
      return { ok: false, step: error.contract ? "contract" : real?.step || stepOf(error), message: [error.message, real && real.message !== error.message ? real.message : ""].filter(Boolean).join(" - ").slice(0, 400), ms: now() - started };
    }
  }

  return { refresh, start, stop: () => clearInterval(timer), set, wrap, report, names, test, fallback, askShared, current: () => settings };
}

module.exports = { AGENTS, createAiAgents, normalizeAgents, normalizeFoundry, stepOf };
