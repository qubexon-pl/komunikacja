"use strict";
/* podavo.voyage's e-mail: HTML (table layout and inline styles, so Gmail, Outlook and phones show it the same) and the
   same content as plain text. The logo is a PNG, because most mail apps do not show SVG. Every value is escaped. */

const FONT = "Archivo,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * baseUrl: the app's address; preheader: the line mail apps show next to the subject; card: { title, lines } (the trip);
 * button: { label, url }; note: small print.
 */
function brandedEmail({ baseUrl, lang = "pl", preheader = "", title, paragraphs = [], card = null, button = null, note = [] }) {
  const h = escapeHtml;
  const cardLines = card ? card.lines.filter(Boolean) : [];
  const L = (pl, en) => (lang === "en" ? en : pl);
  const text = [
    title,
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
<tr><td style="padding:0 4px 18px"><table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr>
<td><img src="${h(baseUrl)}/assets/logo-180.png" width="40" height="40" alt="" style="display:block;border:0;border-radius:10px"></td>
<td style="padding-left:10px;font:700 18px/1.2 ${FONT};color:#173B70">podavo.voyage</td></tr></table></td></tr>
<tr><td bgcolor="#FFFFFF" style="background:#FFFFFF;border:1px solid #E3EAF3;border-radius:20px;padding:28px 24px;overflow-wrap:anywhere;word-break:break-word">
<h1 style="margin:0 0 16px;font:700 23px/1.3 ${FONT};color:#173B70">${h(title)}</h1>
${paragraphs.map((p) => `<p style="margin:0 0 16px;font:400 16px/1.55 ${FONT};color:#172B45">${h(p)}</p>`).join("\n")}
${card ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 20px"><tr><td bgcolor="#F3F7FC" style="background:#F3F7FC;border-radius:14px;padding:14px 16px;font:400 15px/1.5 ${FONT};color:#52637A"><b style="font-size:16px;color:#172B45">${h(card.title)}</b>${cardLines.map((line) => `<br>${h(line)}`).join("")}</td></tr></table>` : ""}
${button ? `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 18px"><tr><td bgcolor="#173B70" style="background:#173B70;border-radius:12px"><a href="${h(button.url)}" style="display:inline-block;padding:14px 24px;font:700 16px/1.2 ${FONT};color:#FFFFFF;text-decoration:none">${h(button.label)}</a></td></tr></table>
<p style="margin:0 0 16px;font:400 13px/1.5 ${FONT};color:#52637A">${L("Przycisk nie działa? Skopiuj ten adres do przeglądarki:", "The button does not work? Copy this address into your browser:")}<br><a href="${h(button.url)}" style="color:#2060A8;word-break:break-all">${h(button.url)}</a></p>` : ""}
${note.map((line) => `<p style="margin:0 0 6px;font:400 13px/1.5 ${FONT};color:#52637A">${h(line)}</p>`).join("\n")}
</td></tr></table></td></tr></table></body></html>`;
  return { text, html };
}

module.exports = { brandedEmail, escapeHtml };
