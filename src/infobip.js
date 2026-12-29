"use strict";
/* E-mail through Infobip (POST /email/4/messages), the same account and setting names as Podavo Clean (qubexon-pl/tidy):
     INFOBIP_BASE_URL       the account's API address, e.g. https://xxxxxx.api.infobip.com
     INFOBIP_API_KEY        API key with the e-mail scope
     INFOBIP_EMAIL_API_KEY  optional: a separate key for e-mail
     INFOBIP_EMAIL_SENDER   sender, an address on a domain verified in Infobip, e.g. noreply@podavo.pl
   In Azure the key is a Key Vault reference. When Azure cannot read the secret, the app gets the reference itself as
   the value ("@Microsoft.KeyVault(…)"): that counts as missing. */

const isUnresolved = (value) => /^@Microsoft\.KeyVault\(/i.test(value);
/** Mail apps show "Podavo" as the sender, not "noreply". A setting that already has a name ("X <a@b>") stays as it is. */
const SENDER_NAME = "Podavo";
const namedSender = (address) => (!address || address.includes("<") ? address : `${SENDER_NAME} <${address}>`);
const setting = (env, name) => {
  const value = (env[name] || "").trim();
  return isUnresolved(value) ? "" : value;
};

function infobipConfig(env = process.env) {
  return {
    baseUrl: setting(env, "INFOBIP_BASE_URL").replace(/\/+$/, ""),
    apiKey: setting(env, "INFOBIP_EMAIL_API_KEY") || setting(env, "INFOBIP_API_KEY"),
    sender: setting(env, "INFOBIP_EMAIL_SENDER"),
  };
}
function isInfobipConfigured(env = process.env) {
  const { baseUrl, apiKey, sender } = infobipConfig(env);
  return Boolean(baseUrl && apiKey && sender);
}

/** Which settings are there, never their values: "set", "missing" or "unresolved" (Azure could not read the Key Vault). */
function infobipSettings(env = process.env) {
  return ["INFOBIP_BASE_URL", "INFOBIP_API_KEY", "INFOBIP_EMAIL_SENDER"].map((name) => {
    const value = (env[name] || "").trim();
    return { name, state: !value ? "missing" : isUnresolved(value) ? "unresolved" : "set" };
  });
}

const mask = (email) => String(email).replace(/^(.).*(@.*)$/, "$1***$2");

/** Infobip answers 200 also for a message it will not deliver (status group REJECTED), so the status is checked too. */
async function sendInfobipEmail(env, { to, subject, text, html }, { fetchSource = fetch, log = console } = {}) {
  const { baseUrl, apiKey, sender } = infobipConfig(env);
  let response;
  let raw;
  try {
    response = await fetchSource(`${baseUrl}/email/4/messages`, {
      method: "POST",
      headers: { Authorization: `App ${apiKey}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ messages: [{ destinations: [{ to: [{ destination: to }] }], sender: namedSender(sender), content: { subject, text, ...(html ? { html } : {}) } }] }),
      signal: AbortSignal.timeout(15000),
    });
    raw = await response.text();
  } catch (error) {
    throw new Error(`Infobip: no connection (${error.message})`);
  }
  let answer = null;
  try { answer = JSON.parse(raw); } catch { /* not JSON: the text itself is the reason */ }
  if (!response.ok) {
    const reason = answer?.requestError?.serviceException?.text || answer?.errorMessage || answer?.description || raw.slice(0, 300);
    throw new Error(`Infobip ${response.status}: ${reason}`);
  }
  const message = answer?.messages?.[0];
  const status = message?.status || {};
  if (status.groupName === "REJECTED") throw new Error(`Infobip rejected the message: ${status.name || "?"} - ${status.description || ""}`);
  log.log(`Infobip e-mail → ${mask(to)}: ${status.groupName || "?"} / ${status.name || "?"} (messageId ${message?.messageId || "?"})`);
  return { status: status.name || "", messageId: message?.messageId || "" };
}

module.exports = { infobipSettings, isInfobipConfigured, namedSender, sendInfobipEmail };
