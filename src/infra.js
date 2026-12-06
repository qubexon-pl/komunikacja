"use strict";

// Infrastructure analysis for administrators (/admin → Infrastruktura), the same as Podavo Clean's
// (tidy/react/server/infra.ts): how the App Service plan, the web app and the Azure SQL database were used over the
// last 24 hours, visitors counted by the app itself, and plain advice whether a bigger plan is worth it.
//
// Metrics come from Azure Monitor (management plane), so reading them never wakes a serverless database. The answer
// is kept for 5 minutes.
//
// Access: the web app's managed identity needs "Monitoring Reader" and "Reader" on the resource group, once:
//   az role assignment create --assignee <principalId of podavo-voyage> --role "Monitoring Reader" --scope /subscriptions/<sub>/resourceGroups/rg-podavo-voyage-sdc
//   az role assignment create --assignee <principalId of podavo-voyage> --role "Reader" --scope /subscriptions/<sub>/resourceGroups/rg-podavo-voyage-sdc
// Locally it uses your `az login` session.
//
// Settings (each optional; App Service fills most of them itself):
//   VOYAGE_AZURE_SUBSCRIPTION (else from WEBSITE_OWNER_NAME), VOYAGE_AZURE_RESOURCE_GROUP (else WEBSITE_RESOURCE_GROUP,
//   else rg-podavo-voyage-sdc), VOYAGE_AZURE_APP (else WEBSITE_SITE_NAME, else app-podavo-voyage-sdc), VOYAGE_AZURE_PLAN (else
//   the web app's own plan), VOYAGE_SQL_SERVER_NAME (else the first part of AZURE_SQL_SERVER), AZURE_SQL_DATABASE.
//   The database may live in another resource group: VOYAGE_SQL_RESOURCE_GROUP.
const crypto = require("node:crypto");

const DAYS = 7;
const CACHE_MS = 5 * 60 * 1000;

function targets(env = process.env) {
  const e = (k) => String(env[k] || "").trim();
  const subscription = e("VOYAGE_AZURE_SUBSCRIPTION") || e("WEBSITE_OWNER_NAME").split("+")[0];
  const rg = e("VOYAGE_AZURE_RESOURCE_GROUP") || e("WEBSITE_RESOURCE_GROUP") || "rg-podavo-voyage-sdc";
  const app = e("VOYAGE_AZURE_APP") || e("WEBSITE_SITE_NAME") || "app-podavo-voyage-sdc";
  const sqlServer = e("VOYAGE_SQL_SERVER_NAME") || e("AZURE_SQL_SERVER").split(".")[0];
  const sqlRg = e("VOYAGE_SQL_RESOURCE_GROUP") || rg;
  const base = (group) => `/subscriptions/${subscription}/resourceGroups/${group}/providers`;
  return {
    subscription, rg, app: `${base(rg)}/Microsoft.Web/sites/${app}`, appName: app,
    plan: e("VOYAGE_AZURE_PLAN") ? `${base(rg)}/Microsoft.Web/serverfarms/${e("VOYAGE_AZURE_PLAN")}` : null,
    db: sqlServer && e("AZURE_SQL_DATABASE") ? `${base(sqlRg)}/Microsoft.Sql/servers/${sqlServer}/databases/${e("AZURE_SQL_DATABASE")}` : null,
  };
}

const avg = (s) => { const v = (s?.points || []).map((p) => p.average).filter((x) => typeof x === "number"); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
const max = (s) => { const v = (s?.points || []).map((p) => p.maximum ?? p.average).filter((x) => typeof x === "number"); return v.length ? Math.max(...v) : null; };
const sum = (s) => (s?.points || []).reduce((n, p) => n + (p.total ?? 0), 0);
const hourly = (s, f) => (s?.points || []).map((p) => ({ at: p.at, value: p[f] ?? 0 }));
const pct = (v) => (v === null || v === undefined ? "—" : `${Math.round(v)}%`);

// App Service plan sizes, and the next size up for each (same family first, then the next family).
const SKUS = {
  F1: { cores: null, ram: "1 GB", next: "B1" }, D1: { cores: null, ram: "1 GB", next: "B1" },
  B1: { cores: 1, ram: "1,75 GB", next: "B2" }, B2: { cores: 2, ram: "3,5 GB", next: "B3" }, B3: { cores: 4, ram: "7 GB", next: "P1v3" },
  S1: { cores: 1, ram: "1,75 GB", next: "S2" }, S2: { cores: 2, ram: "3,5 GB", next: "S3" }, S3: { cores: 4, ram: "7 GB", next: "P1v3" },
  P0v3: { cores: 1, ram: "4 GB", next: "P1v3" }, P1v3: { cores: 2, ram: "8 GB", next: "P2v3" }, P2v3: { cores: 4, ram: "16 GB", next: "P3v3" }, P3v3: { cores: 8, ram: "32 GB", next: null },
  P1v2: { cores: 1, ram: "3,5 GB", next: "P2v2" }, P2v2: { cores: 2, ram: "7 GB", next: "P3v2" }, P3v2: { cores: 4, ram: "14 GB", next: "P1v3" },
};
const skuKey = (sku) => Object.keys(SKUS).find((k) => k.toLowerCase() === String(sku || "").trim().toLowerCase()) || null;
// What to move to from this plan: always a different, bigger plan than the current one.
function upgrade(sku) {
  const next = SKUS[skuKey(sku)]?.next;
  if (!next) return "wyższy plan albo więcej instancji (skalowanie w poziomie)";
  const n = SKUS[next];
  const size = [n.cores ? `${n.cores} ${n.cores === 1 ? "rdzeń" : n.cores < 5 ? "rdzenie" : "rdzeni"}` : null, `${n.ram} RAM`].filter(Boolean).join(", ");
  return `${next} (${size})`;
}

// One verdict for the App Service plan, so the panel never shows "upgrade" and "no change needed" side by side.
function planAdvice(p) {
  const cpuAvg = p.cpuAvg ?? null, cpuMax = p.cpuMax ?? null, memAvg = p.memAvg ?? null;
  const cpuBusy = (cpuAvg ?? 0) > 70 || ((cpuAvg ?? 0) >= 40 && (cpuMax ?? 0) > 95);
  const memBusy = (memAvg ?? 0) > 80;
  if (cpuBusy || memBusy) {
    const why = [
      cpuBusy ? `procesor średnio ${pct(cpuAvg)}, szczyt ${pct(cpuMax)}` : null,
      memBusy ? `pamięć średnio ${pct(memAvg)}${skuKey(p.sku) === "B1" || skuKey(p.sku) === "S1" ? " (Voyage trzyma w pamięci rozkłady i sieć lotów)" : ""}` : null,
    ].filter(Boolean).join("; ");
    return { level: "warn", resource: "plan", text: `Plan ${p.sku} jest mocno obciążony: ${why}. Rozważ ${upgrade(p.sku)}.` };
  }
  if (cpuAvg === null && memAvg === null) return { level: "info", resource: "plan", text: `Brak metryk planu ${p.sku} z ostatniej doby.` };
  if ((cpuMax ?? 0) > 95) return { level: "info", resource: "plan", text: `Plan ${p.sku} wystarcza: procesor średnio ${pct(cpuAvg)}, pamięć ${pct(memAvg)}. Były krótkie skoki procesora do ${pct(cpuMax)}; zmiana planu nie jest potrzebna, chyba że w tych chwilach rośnie czas odpowiedzi.` };
  if ((cpuAvg ?? 0) < 40 && (memAvg ?? 0) < 70) return { level: "ok", resource: "plan", text: `Plan ${p.sku} wystarcza: procesor średnio ${pct(cpuAvg)}, pamięć ${pct(memAvg)}. Zmiana planu nie jest potrzebna.` };
  return { level: "info", resource: "plan", text: `Plan ${p.sku} daje radę przy umiarkowanym obciążeniu (procesor średnio ${pct(cpuAvg)}, pamięć ${pct(memAvg)}). Jeśli wzrośnie, następny krok to ${upgrade(p.sku)}.` };
}

// Plain-language advice: is the current plan enough, or is a higher one worth it.
function advise(r) {
  const out = [];
  const p = r.plan, a = r.app, d = r.database;
  if (p) out.push(planAdvice(p));
  if (a) {
    if (a.requests > 0 && a.errors5xx / a.requests > 0.01) out.push({ level: "warn", text: `${a.errors5xx} odpowiedzi z błędem 5xx na ${a.requests} żądań w ciągu doby (${((a.errors5xx / a.requests) * 100).toFixed(1)}%). Sprawdź logi aplikacji.` });
    if ((a.responseAvgMs ?? 0) > 2000) out.push({ level: "warn", text: `Średni czas odpowiedzi to ${a.responseAvgMs} ms. Jeśli procesor nie jest obciążony, przyczyną bywa wybudzanie bazy serverless albo wolne źródła danych (loty, rozkłady).` });
  }
  if (d) {
    if (/paused/i.test(d.status) && d.freeLimit && d.freeLimitBehavior !== "BillOverUsage") out.push({ level: "warn", text: "Baza jest wstrzymana po wykorzystaniu darmowego limitu na ten miesiąc. Aby działała bez przerw, ustaw „Continue using database for additional charges” albo poczekaj do 1. dnia miesiąca." });
    else if (/paused/i.test(d.status)) out.push({ level: "info", text: "Baza jest uśpiona (auto-pause). Pierwsze żądanie ją obudzi — może to potrwać do minuty." });
    if ((d.cpuMax ?? 0) > 80) out.push({ level: "warn", text: `Baza dochodzi do ${pct(d.cpuMax)} procesora. Rozważ wyższy limit vCore.` });
    if ((d.storagePct ?? 0) > 80) out.push({ level: "warn", text: `Baza zajmuje ${pct(d.storagePct)} dostępnego miejsca. Zwiększ maksymalny rozmiar.` });
  }
  if (!out.length && !r.azureError) out.push({ level: "ok", text: "Wszystko w normie." });
  return out;
}

function createInfra({ env = process.env, fetchSource = fetch, credential = null, now = Date.now } = {}) {
  /* ---------- visitors, counted in memory (reset when the app restarts) ---------- */
  const visitors = new Map(); // day → hashed IPs
  const signedIn = new Map(); // day → user ids
  const startedAt = new Date(now()).toISOString();
  const day = () => new Date(now()).toISOString().slice(0, 10);
  function bump(map, value) {
    const d = day();
    if (!map.has(d)) {
      map.set(d, new Set());
      for (const k of [...map.keys()].sort().slice(0, -DAYS)) map.delete(k);
    }
    const set = map.get(d);
    if (set.size < 100000) set.add(value);
  }
  // A page was opened. The IP is only kept as a salted hash, per day.
  const countVisit = (ip) => bump(visitors, crypto.createHash("sha256").update(`${day()}|${ip}`).digest("base64url").slice(0, 16));
  // A signed-in user called the API.
  const countUser = (userId) => bump(signedIn, String(userId));
  function visitorReport() {
    const days = [...new Set([...visitors.keys(), ...signedIn.keys()])].sort().reverse();
    return { since: startedAt, days: days.map((d) => ({ day: d, visitors: visitors.get(d)?.size ?? 0, signedIn: signedIn.get(d)?.size ?? 0 })) };
  }

  /* ---------- Azure Monitor ---------- */
  let cred = credential;
  async function arm(path) {
    if (!cred) { const { DefaultAzureCredential } = require("@azure/identity"); cred = new DefaultAzureCredential(); }
    const token = await cred.getToken("https://management.azure.com/.default");
    const res = await fetchSource(`https://management.azure.com${path}`, { headers: { authorization: `Bearer ${token.token}` }, signal: AbortSignal.timeout(20000) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(body?.error?.message || `Azure ${res.status}`), { status: res.status });
    return body;
  }
  async function metrics(resource, names, aggs) {
    const q = new URLSearchParams({ "api-version": "2023-10-01", metricnames: names.join(","), timespan: "PT24H", interval: "PT1H", aggregation: aggs.join(",") });
    const body = await arm(`${resource}/providers/Microsoft.Insights/metrics?${q}`);
    const out = {};
    for (const v of body.value || []) out[v.name.value] = { name: v.name.localizedValue || v.name.value, unit: v.unit, points: (v.timeseries?.[0]?.data || []).map((p) => ({ at: p.timeStamp, average: p.average, maximum: p.maximum, total: p.total })) };
    return out;
  }

  // This Node process itself (this instance only).
  const proc = () => { const m = process.memoryUsage(); return { uptimeSec: Math.round(process.uptime()), rssMb: Math.round(m.rss / 1048576), heapMb: Math.round(m.heapUsed / 1048576), node: process.version }; };
  let cache = null;
  async function report() {
    if (cache && now() - cache.at < CACHE_MS) return { ...cache.report, visitors: visitorReport(), process: proc() };
    const t = targets(env);
    const r = { at: new Date(now()).toISOString(), azureError: null, resources: { app: t.appName, resourceGroup: t.rg }, visitors: visitorReport(), advice: [] };
    try {
      if (!t.subscription) throw Object.assign(new Error("Nie wiem, w której subskrypcji jest aplikacja. Ustaw VOYAGE_AZURE_SUBSCRIPTION (na Azure ustawia się samo)."), { status: 0, plain: true });
      const site = await arm(`${t.app}?api-version=2023-12-01`);
      const plan = t.plan || site?.properties?.serverFarmId;
      const [planInfo, planM, appM, dbInfo, dbM] = await Promise.all([
        plan ? arm(`${plan}?api-version=2023-12-01`) : null,
        plan ? metrics(plan, ["CpuPercentage", "MemoryPercentage"], ["Average", "Maximum"]) : {},
        metrics(t.app, ["Requests", "Http5xx", "HttpResponseTime"], ["Total", "Average"]),
        t.db ? arm(`${t.db}?api-version=2023-08-01`).catch(() => null) : null,
        t.db ? metrics(t.db, ["cpu_percent", "storage_percent"], ["Average", "Maximum"]).catch(() => ({})) : {},
      ]);
      if (planInfo) r.plan = {
        name: planInfo.name, sku: planInfo?.sku?.name ?? "?", tier: planInfo?.sku?.tier ?? "?",
        workers: planInfo?.properties?.numberOfWorkers ?? planInfo?.sku?.capacity ?? 1,
        cpuAvg: avg(planM.CpuPercentage), cpuMax: max(planM.CpuPercentage), memAvg: avg(planM.MemoryPercentage), memMax: max(planM.MemoryPercentage),
        cpu: hourly(planM.CpuPercentage, "average"),
      };
      const rt = avg(appM.HttpResponseTime);
      r.app = { state: site?.properties?.state ?? "?", requests: sum(appM.Requests), errors5xx: sum(appM.Http5xx), responseAvgMs: rt === null ? null : Math.round(rt * 1000), requestsHourly: hourly(appM.Requests, "total") };
      if (dbInfo) r.database = {
        name: dbInfo.name, status: dbInfo?.properties?.status ?? "?", sku: [dbInfo?.sku?.tier, dbInfo?.sku?.name].filter(Boolean).join(" · ") || "?",
        freeLimit: dbInfo?.properties?.useFreeLimit ?? null, freeLimitBehavior: dbInfo?.properties?.freeLimitExhaustionBehavior ?? null,
        cpuAvg: avg(dbM.cpu_percent), cpuMax: max(dbM.cpu_percent), storagePct: max(dbM.storage_percent),
      };
    } catch (error) {
      r.azureError = error.plain ? error.message
        : error.status === 403 || error.status === 401
          ? `Aplikacja nie ma dostępu do metryk Azure. Nadaj tożsamości zarządzanej ${t.appName} role „Monitoring Reader” i „Reader” na grupie zasobów ${t.rg} (polecenia w README).`
          : `Nie udało się pobrać metryk z Azure: ${error.message}`;
      console.warn("infra:", error.message);
    }
    r.advice = advise(r);
    cache = { at: now(), report: r };
    return { ...r, process: proc() };
  }

  return { countVisit, countUser, report };
}

module.exports = { advise, createInfra, targets, upgrade };
