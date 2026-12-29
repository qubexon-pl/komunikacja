"use strict";
/* podavo.voyage's e-mail: HTML (table layout and inline styles, so Gmail, Outlook and phones show it the same) and the
   same content as plain text. The header (wordmark and the painted journey) is one JPG, because most mail apps do not
   show SVG, and its own white background keeps the wordmark readable in dark mode. Every value is escaped. */

const FONT = "Archivo,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The app's public address for messages that do not answer a request (codes, price alerts). */
const appBaseUrl = (env = process.env) => (env.APP_BASE_URL || env.APP_URL || "https://voyage.podavo.pl").trim().replace(/\/+$/, "");

/** One large coloured line. A code of six digits is split blue / coral by colour and padding only, so it copies as 123456. */
function highlightHtml({ label, value }) {
  const h = escapeHtml;
  const code = /^\d{6}$/.test(value);
  const big = code
    ? `<span style="color:#1F63B3">${value.slice(0, 3)}</span><span style="color:#C8492B;padding-left:10px">${value.slice(3)}</span>`
    : `<span style="color:#C8492B">${h(value)}</span>`;
  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 20px"><tr><td align="center" bgcolor="#EAF2FB" style="background:#EAF2FB;border:2px dashed #F2B84B;border-radius:16px;padding:16px 8px 18px">
<div style="margin:0 0 6px;font:700 13px/1.4 ${FONT};color:#52637A">${h(label)}</div>
<div style="font:800 ${code ? "42px/1.15 'Courier New',Consolas,monospace;letter-spacing:6px;padding-left:6px" : `36px/1.2 ${FONT}`};white-space:nowrap">${big}</div>
</td></tr></table>`;
}

/**
 * baseUrl: the app's address; preheader: the line mail apps show next to the subject; card: { title, lines } (the trip);
 * highlight: { label, value }, the code or price in large coloured type; button: { label, url }; note: small print.
 */
function brandedEmail({ baseUrl, lang = "pl", preheader = "", title, paragraphs = [], highlight = null, card = null, button = null, note = [] }) {
  const h = escapeHtml;
  const cardLines = card ? card.lines.filter(Boolean) : [];
  const L = (pl, en) => (lang === "en" ? en : pl);
  const text = [
    title,
    ...(highlight ? [`${highlight.label}: ${highlight.value}`] : []),
    ...paragraphs,
    ...(card ? [[card.title, ...cardLines].join("\n")] : []),
    ...(button ? [`${button.label}:\n${button.url}`] : []),
    ...(note.length ? [note.join("\n")] : []),
  ].join("\n\n");
  const html = `<!DOCTYPE html>
<html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"><title>${h(title)}</title></head>
<body style="margin:0;padding:0;background:#F3F7FC">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${h(preheader)}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#F3F7FC"><tr><td align="center" style="padding:28px 16px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:540px">
<tr><td bgcolor="#FFFFFF" style="background:#FFFFFF;border:1px solid #E3EAF3;border-bottom:0;border-radius:20px 20px 0 0;overflow:hidden;font:700 22px/1.4 ${FONT};color:#1F63B3"><img src="${h(baseUrl)}/assets/email/header.jpg" width="540" alt="podavo.voyage" style="display:block;width:100%;height:auto;border:0;border-radius:19px 19px 0 0"></td></tr>
<tr><td bgcolor="#FFFFFF" style="background:#FFFFFF;border:1px solid #E3EAF3;border-top:0;border-radius:0 0 20px 20px;padding:26px 24px;overflow-wrap:anywhere;word-break:break-word">
<h1 style="margin:0 0 16px;font:700 23px/1.3 ${FONT};color:#173B70">${h(title)}</h1>
${highlight ? highlightHtml(highlight) : ""}
${paragraphs.map((p) => `<p style="margin:0 0 16px;font:400 16px/1.55 ${FONT};color:#172B45">${h(p)}</p>`).join("\n")}
${card ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 20px"><tr><td bgcolor="#F3F7FC" style="background:#F3F7FC;border-radius:14px;padding:14px 16px;font:400 15px/1.5 ${FONT};color:#52637A"><b style="font-size:16px;color:#172B45">${h(card.title)}</b>${cardLines.map((line) => `<br>${h(line)}`).join("")}</td></tr></table>` : ""}
${button ? `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 18px"><tr><td bgcolor="#1F63B3" style="background:#1F63B3;border-radius:12px"><a href="${h(button.url)}" style="display:inline-block;padding:14px 24px;font:700 16px/1.2 ${FONT};color:#FFFFFF;text-decoration:none">${h(button.label)}</a></td></tr></table>
<p style="margin:0 0 16px;font:400 13px/1.5 ${FONT};color:#52637A">${L("Przycisk nie działa? Skopiuj ten adres do przeglądarki:", "The button does not work? Copy this address into your browser:")}<br><a href="${h(button.url)}" style="color:#2060A8;word-break:break-all">${h(button.url)}</a></p>` : ""}
${note.map((line) => `<p style="margin:0 0 6px;font:400 13px/1.5 ${FONT};color:#52637A">${h(line)}</p>`).join("\n")}
</td></tr>
<tr><td align="center" style="padding:16px 8px 0;font:400 12px/1.5 ${FONT};color:#64748B">podavo.voyage · ${L("podróże w jednym miejscu", "your trips in one place")}</td></tr></table></td></tr></table></body></html>`;
  return { text, html };
}

module.exports = { appBaseUrl, brandedEmail, escapeHtml };
