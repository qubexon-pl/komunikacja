"use strict";

// Travelpayouts Drive: confirms to Travelpayouts that the site is ours and turns links to its partner brands into
// affiliate links. The project number is public (it is in the page). The code goes into the page on the server, not in
// index.html, so the Android/iOS apps, which ship that file, stay without it: Drive is for websites only.
const PROJECT_ID = "627364";

// The code from the Travelpayouts account (Drive > Manual installation). Only type and data-consent are ours: the browser
// does not run text/plain, and assets/app.consent.js runs it after the visitor agrees (cookies need consent first).
const DRIVE_CODE = `<script type="text/plain" data-consent="partner" nowprocket data-noptimize="1" data-cfasync="false" data-wpfc-render="false" seraph-accel-crit="1" data-no-defer="1" data-cmp-ab="2">
  (function () {
      var script = document.createElement("script");
      script.async = 1;
      script.setAttribute("data-cmp-ab","2");
      script.src = 'https://emrldtp.com/${Buffer.from(PROJECT_ID).toString("base64").replace(/=+$/, "")}.js?t=${PROJECT_ID}';
      document.head.appendChild(script);
  })();
</script>`;

/**
 * On the public site only (an https address or production), and never with TRAVELPAYOUTS_DRIVE=off.
 * Signed-in people get pages without it: with its offers feature on, Drive sends the HTML of every page it sees,
 * also after moving inside the app, to Travelpayouts, and theirs shows trips, bookings and names.
 * TRAVELPAYOUTS_DRIVE=all adds it for them too.
 */
function driveEnabled(env = process.env, signedIn = false) {
  const mode = String(env.TRAVELPAYOUTS_DRIVE || "").trim().toLowerCase();
  if (/^(off|0|false|no)$/.test(mode)) return false;
  if (signedIn && mode !== "all") return false;
  return env.NODE_ENV === "production" || String(env.APP_BASE_URL || "").startsWith("https://");
}

/** The page with the Drive code as the first script in <head>, after the charset, viewport and title. */
function withDrive(html, signedIn = false, env = process.env) {
  if (!driveEnabled(env, signedIn)) return html;
  return html.replace(/<script\b|<\/head>/i, (tag) => `${DRIVE_CODE}\n${tag}`);
}

module.exports = { DRIVE_CODE, driveEnabled, withDrive };
