"use strict";

// Push to the Android app through Firebase Cloud Messaging (HTTP v1 API). Used only by src/push.js.
//
// Setting: PODAVO_FCM_SERVICE_ACCOUNT, the JSON key of a Google service account that has only the role "Firebase Cloud
// Messaging API Admin" (docs/MOBILE.md), as it is or in base64. Empty or unreadable = push to the app is off.
// The key signs a request for an access token, which works for an hour; the key itself is never sent anywhere.

const { createSign, createPrivateKey } = require("node:crypto");

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SCOPE = "https://www.googleapis.com/auth/firebase.messaging";
const CHANNEL = "podavo"; // the notification channel the app creates (assets/app.push.js, AndroidManifest.xml)
const TIMEOUT_MS = 10000;

function readAccount(raw, log = console) {
  const text = String(raw || "").trim();
  if (!text) return null;
  try {
    const a = JSON.parse(text.startsWith("{") ? text : Buffer.from(text, "base64").toString("utf8"));
    if (!/^[a-z0-9-]+$/.test(a.project_id || "") || !a.client_email) throw new Error("missing fields");
    return { project: a.project_id, email: a.client_email, key: createPrivateKey(a.private_key) };
  } catch {
    // The value is a secret: say only that it cannot be read (also an unresolved Key Vault reference ends here).
    log.warn("push: PODAVO_FCM_SERVICE_ACCOUNT is not a readable service account key; push to the Android app is off.");
    return null;
  }
}

function createFcm({ env = process.env, fetchSource = fetch, now = () => Date.now(), log = console } = {}) {
  const account = readAccount(env.PODAVO_FCM_SERVICE_ACCOUNT, log);
  let access = null; // { token, until }
  let asking = null;

  async function requestAccess() {
    const iat = Math.floor(now() / 1000);
    const part = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const unsigned = `${part({ alg: "RS256", typ: "JWT" })}.${part({ iss: account.email, scope: SCOPE, aud: TOKEN_URL, iat, exp: iat + 3600 })}`;
    const assertion = `${unsigned}.${createSign("RSA-SHA256").update(unsigned).sign(account.key, "base64url")}`;
    const r = await fetchSource(TOKEN_URL, {
      method: "POST",
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = await r.json().catch(() => ({}));
    if (!r.ok || !body.access_token) throw new Error(`Google sign-in ${r.status} ${body.error_description || body.error || ""}`.trim());
    access = { token: body.access_token, until: now() + ((Number(body.expires_in) || 3600) - 300) * 1000 };
    return access.token;
  }
  // Many devices at once share one request for the token.
  function accessToken() {
    if (access && now() < access.until) return Promise.resolve(access.token);
    asking ||= requestAccess().finally(() => { asking = null; });
    return asking;
  }

  /** Sends one message to one device. A failure carries `gone: true` when the device can never be reached again. */
  async function send(token, msg, { urgent = true } = {}) {
    const bearer = await accessToken();
    const r = await fetchSource(`https://fcm.googleapis.com/v1/projects/${account.project}/messages:send`, {
      method: "POST",
      headers: { Authorization: `Bearer ${bearer}`, "Content-Type": "application/json" },
      body: JSON.stringify({ message: {
        token,
        notification: { title: msg.title, body: msg.body },
        data: { url: msg.url },
        android: { priority: urgent ? "HIGH" : "NORMAL", ttl: "86400s", notification: { channel_id: CHANNEL, ...(msg.tag ? { tag: msg.tag } : {}) } },
      } }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (r.ok) return;
    if (r.status === 401) access = null; // ask for a new token next time
    const { error: e = {} } = await r.json().catch(() => ({}));
    const code = (e.details || []).find((d) => d.errorCode)?.errorCode || e.status || "";
    const error = new Error(`${code} ${e.message || ""}`.trim());
    error.statusCode = r.status;
    // Not every INVALID_ARGUMENT: a mistake in the message itself must not delete everybody's devices.
    error.gone = code === "UNREGISTERED" || (code === "INVALID_ARGUMENT" && /registration token/i.test(e.message || ""));
    throw error;
  }

  return { ready: () => !!account, send };
}

module.exports = { createFcm, CHANNEL };
