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
  ask: { title: "Zapytaj AI", what: "Odpowiada na pytania o miasto w zakładce „Zapytaj” zwiedzania.", name: "Podavo AI", timeoutSec: 60 },
  day: { title: "Planer dni", what: "Rozkłada zebrane miejsca na dni w „Moich miejscach”.", name: "Planer Podavo", timeoutSec: 90 },
};
const KEYS = Object.keys(AGENTS);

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
      instructions: typeof a.instructions === "string" ? a.instructions.replace(/\r/g, "").trim().slice(0, 1000) : "",
    };
  }
  return out;
}

// Which step a failure belongs to (the same words as Clean's "Sprawdź połączenie").
function stepOf(error) {
  const m = String(error?.message || error || "");
  if (error?.refusal) return "refused";
  if (/no model configured|nie jest włączon|set the model/i.test(m)) return "config";
  if (/HTTP 40[13]|credential|token|AADSTS|authenticat|unauthori[sz]ed|forbidden|api.?key/i.test(m)) return "auth";
  if (/timeout|timed out|aborted/i.test(m)) return "timeout";
  if (/JSON|Unexpected token/i.test(m)) return "format";
  if (/HTTP \d+|\b[45]\d\d\b/.test(m)) return "http";
  return "other";
}

function createAiAgents({ read, save, now = Date.now } = {}) {
  let settings = normalizeAgents(null);
  let meta = { updatedAt: null, updatedBy: null };
  const stats = Object.fromEntries(KEYS.map((k) => [k, { calls: 0, ok: 0, errors: 0, totalMs: 0, lastAt: null, lastError: null }]));
  const since = new Date(now()).toISOString();

  async function refresh() {
    if (!read) return settings;
    try {
      const row = await read("aiAgents");
      const stored = row ? JSON.parse(row.value) : null;
      settings = normalizeAgents(stored?.agents);
      meta = { updatedAt: row?.updatedAt ? new Date(row.updatedAt).toISOString() : null, updatedBy: stored?.updatedBy || null };
    } catch (error) { console.warn("AI agents settings not readable:", error.message); }
    return settings;
  }
  let timer = null;
  function start(refreshMs = 60000) { refresh(); timer = setInterval(refresh, refreshMs); timer.unref?.(); }
  async function set(input, user) {
    const next = normalizeAgents(input);
    const updatedBy = String(user?.displayName || user?.email || "");
    if (save) await save("aiAgents", JSON.stringify({ agents: next, updatedBy }));
    settings = next;
    meta = { updatedAt: new Date(now()).toISOString(), updatedBy };
    return settings;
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
    const view = {
      enabled: () => Boolean(llm?.enabled?.() && cfg().enabled),
      askJson: (ask) => track(() => llm.askJson(tune(ask))),
      provider: (...a) => llm?.provider?.(...a),
      model: (...a) => llm?.model?.(...a),
      label: (...a) => llm?.label?.(...a),
    };
    if (llm?.runAgent) view.runAgent = (ask) => track(() => llm.runAgent(tune(ask)));
    return view;
  }

  // For the admin page: settings, what each agent did since the app started.
  function report() {
    return {
      since,
      ...meta,
      agents: KEYS.map((key) => {
        const s = stats[key];
        const done = s.ok + s.errors;
        return { key, title: AGENTS[key].title, what: AGENTS[key].what, defaultName: AGENTS[key].name, ...settings[key],
          stats: { calls: s.calls, ok: s.ok, errors: s.errors, avgMs: done ? Math.round(s.totalMs / done) : null, lastAt: s.lastAt }, lastError: s.lastError };
      }),
    };
  }
  const names = () => Object.fromEntries(KEYS.map((k) => [k, settings[k].name]));

  // "Sprawdź agenta": the real feature once, with a sample from Kraków, through all its steps (and tools).
  async function test(key, { planAgent, cityAsk, dayPlanner }) {
    if (!AGENTS[key]) return { ok: false, step: "config", message: "Nieznany agent.", ms: 0 };
    const feature = { agent: planAgent, ask: cityAsk, day: dayPlanner }[key];
    if (!feature) return { ok: false, step: "config", message: "Ta funkcja nie jest uruchomiona na tym serwerze.", ms: 0 };
    if (!settings[key].enabled) return { ok: false, step: "off", message: "Agent jest wyłączony. Włącz go i zapisz, aby go sprawdzić.", ms: 0 };
    if (!feature.enabled()) return { ok: false, step: "config", message: "Model nie jest skonfigurowany (Admin → AI → Połączenie z modelem).", ms: 0 };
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
      return { ok: true, message, ms: now() - started };
    } catch (error) {
      // The feature hides the model's own error behind a message for travellers; the wrapper kept the real one.
      const after = stats[key].lastError;
      const real = after && after !== before ? after : null;
      return { ok: false, step: error.contract ? "contract" : real?.step || stepOf(error), message: [error.message, real && real.message !== error.message ? real.message : ""].filter(Boolean).join(" — ").slice(0, 400), ms: now() - started };
    }
  }

  return { refresh, start, stop: () => clearInterval(timer), set, wrap, report, names, test, current: () => settings };
}

module.exports = { AGENTS, createAiAgents, normalizeAgents, stepOf };
