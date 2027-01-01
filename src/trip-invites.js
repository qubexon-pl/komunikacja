"use strict";
/* Sharing a trip: finding people while typing, and invitations for people who have no account yet.

   Members of a trip (dbo.TripShare) are always registered users and their endpoints live in FastAPI
   (api/app/routes_trips.py). Someone without an account cannot have such a row, so they get an invitation
   (dbo.TripInvite): an e-mail address and a link, /invite/<token>. It becomes a normal, accepted share when
     - the person signs in for the first time with the invited e-mail address (claimForUser, called at sign-in), or
     - the person opens the link and adds the trip, signed in with any address (Google accounts often use another one).
   This runs in Node because e-mail and sign-in do. The link works once and for 30 days. The token is stored as it is:
   it opens one trip, read-only, and the organiser must be able to copy the link again. */
const crypto = require("node:crypto");
const sql = require("mssql");
const { brandedEmail, escapeHtml } = require("./email-template");
const { tripDays } = require("./push");

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const INVITE_DAYS = 30;
const MAX_MEMBERS = 20; // the same as in api/app/routes_trips.py
const MIN_SEARCH = 3; // letters needed to find people outside one's own trips
const EMAIL_AGAIN_MS = 60 * 60 * 1000; // one e-mail per invited person and trip in this time
const NO_EMAIL_DOMAIN = "@konto.podavo"; // stands in for accounts without an address (src/accounts.js)
const NOT_READY = "Zaproszenia nie są jeszcze włączone na serwerze (uruchom migrację bazy: Actions → Database migration).";

class InviteError extends Error {
  constructor(message, statusCode, code = "") { super(message); this.name = "InviteError"; this.statusCode = statusCode; this.code = code; }
}

const cleanEmail = (value) => {
  const email = typeof value === "string" ? value.trim().toLowerCase() : "";
  return email.length <= 254 && EMAIL.test(email) ? email : "";
};
const oneLine = (value, max) => String(value || "").replace(/[\s\u0000-\u001f\u007f]+/g, " ").trim().slice(0, max);
const maskEmail = (email) => {
  const [local, domain] = String(email).split("@");
  return `${local.slice(0, 1)}***@${domain}`;
};
const missingTable = (error) => error?.number === 208 || /Invalid object name/i.test(error?.message || "");

function rateLimit(limit, windowMs, now) {
  const hits = new Map();
  return (key) => {
    const t = now();
    if (hits.size > 10000) hits.clear();
    const hit = hits.get(key);
    if (!hit || t - hit.start >= windowMs) { hits.set(key, { start: t, count: 1 }); return true; }
    hit.count += 1;
    return hit.count <= limit;
  };
}

/* ---------- database ---------- */
function createInviteRepo(pool) {
  const id = sql.UniqueIdentifier;
  const COLUMNS = `i.token, i.owner_user_id, i.trip_id, i.email, i.owner_location, i.created_at, i.expires_at, i.emailed_at, i.claimed_by,
    CASE WHEN i.expires_at > SYSUTCDATETIME() THEN 1 ELSE 0 END AS live`;
  const invite = (r) => r && {
    token: r.token, ownerId: String(r.owner_user_id).toLowerCase(), tid: r.trip_id, email: r.email, offersLocation: Boolean(r.owner_location),
    createdAt: r.created_at, expiresAt: r.expires_at, emailedAt: r.emailed_at, claimedBy: r.claimed_by ? String(r.claimed_by).toLowerCase() : null,
    live: Boolean(r.live), ownerName: r.display_name,
  };
  return {
    async search(userId, q, limit) {
      const like = q.replace(/[[%_]/g, "[$&]");
      const r = await pool.request().input("me", id, userId).input("q", sql.NVarChar(80), q).input("n", sql.Int, limit)
        .input("start", sql.NVarChar(260), `${like}%`).input("word", sql.NVarChar(260), `% ${like}%`).input("wide", sql.Bit, q.length >= MIN_SEARCH ? 1 : 0)
        .query(`WITH contacts AS (
            SELECT member_user_id AS uid FROM dbo.TripShare WHERE owner_user_id = @me
            UNION SELECT owner_user_id FROM dbo.TripShare WHERE member_user_id = @me)
          SELECT TOP (@n) u.user_id, u.email, u.display_name, CASE WHEN c.uid IS NULL THEN 0 ELSE 1 END AS contact
          FROM dbo.AppUser u LEFT JOIN contacts c ON c.uid = u.user_id
          WHERE u.user_id <> @me AND (c.uid IS NOT NULL OR @wide = 1)
            AND (u.email LIKE @start OR u.display_name COLLATE Latin1_General_100_CI_AI LIKE @start OR u.display_name COLLATE Latin1_General_100_CI_AI LIKE @word)
          ORDER BY CASE WHEN u.email = @q THEN 0 ELSE 1 END, contact DESC, u.display_name;`);
      return r.recordset.map((x) => ({ id: String(x.user_id).toLowerCase(), email: x.email, name: x.display_name, contact: Boolean(x.contact) }));
    },
    async isRegistered(email) {
      const r = await pool.request().input("e", sql.NVarChar(320), email).query("SELECT 1 AS ok FROM dbo.AppUser WHERE email = @e;");
      return r.recordset.length > 0;
    },
    // People already on the trip or invited to it, without the one being invited now.
    async countPeople(ownerId, tid, exceptEmail) {
      const r = await pool.request().input("o", id, ownerId).input("t", sql.VarChar(24), tid).input("e", sql.NVarChar(320), exceptEmail)
        .query(`SELECT (SELECT COUNT(*) FROM dbo.TripShare WHERE owner_user_id = @o AND trip_id = @t AND status <> 'declined')
          + (SELECT COUNT(*) FROM dbo.TripInvite WHERE owner_user_id = @o AND trip_id = @t AND claimed_by IS NULL AND expires_at > SYSUTCDATETIME() AND email <> @e) AS n;`);
      return r.recordset[0].n;
    },
    // One invitation per person and trip. Inviting again keeps an unused link working (30 more days); a used or
    // expired one is replaced by a new link.
    async save({ token, ownerId, tid, email, offersLocation }) {
      const r = await pool.request().input("token", sql.VarChar(43), token).input("o", id, ownerId).input("t", sql.VarChar(24), tid)
        .input("e", sql.NVarChar(320), email).input("loc", sql.Bit, offersLocation ? 1 : 0).input("days", sql.Int, INVITE_DAYS)
        .query(`SET NOCOUNT ON; SET XACT_ABORT ON;
          BEGIN TRANSACTION;
          DELETE FROM dbo.TripInvite WHERE owner_user_id = @o AND (expires_at <= SYSUTCDATETIME() OR (trip_id = @t AND email = @e AND claimed_by IS NOT NULL));
          UPDATE dbo.TripInvite WITH (UPDLOCK, SERIALIZABLE) SET owner_location = @loc, expires_at = DATEADD(day, @days, SYSUTCDATETIME())
            WHERE owner_user_id = @o AND trip_id = @t AND email = @e;
          IF @@ROWCOUNT = 0
            INSERT INTO dbo.TripInvite (token, owner_user_id, trip_id, email, owner_location, expires_at)
              VALUES (@token, @o, @t, @e, @loc, DATEADD(day, @days, SYSUTCDATETIME()));
          COMMIT TRANSACTION;
          SELECT ${COLUMNS} FROM dbo.TripInvite i WHERE i.owner_user_id = @o AND i.trip_id = @t AND i.email = @e;`);
      return invite(r.recordset[0]);
    },
    async emailed(token) {
      await pool.request().input("token", sql.VarChar(43), token).query("UPDATE dbo.TripInvite SET emailed_at = SYSUTCDATETIME() WHERE token = @token;");
    },
    async open(ownerId, tid) {
      const r = await pool.request().input("o", id, ownerId).input("t", sql.VarChar(24), tid)
        .query(`SELECT ${COLUMNS} FROM dbo.TripInvite i WHERE i.owner_user_id = @o AND i.trip_id = @t AND i.claimed_by IS NULL AND i.expires_at > SYSUTCDATETIME() ORDER BY i.created_at;`);
      return r.recordset.map(invite);
    },
    async remove(ownerId, token) {
      await pool.request().input("o", id, ownerId).input("token", sql.VarChar(43), token)
        .query("DELETE FROM dbo.TripInvite WHERE owner_user_id = @o AND token = @token AND claimed_by IS NULL;");
    },
    async setLocation(ownerId, token, offersLocation) {
      const r = await pool.request().input("o", id, ownerId).input("token", sql.VarChar(43), token).input("loc", sql.Bit, offersLocation ? 1 : 0)
        .query("UPDATE dbo.TripInvite SET owner_location = @loc WHERE owner_user_id = @o AND token = @token AND claimed_by IS NULL;");
      return r.rowsAffected[0] > 0;
    },
    async byToken(token) {
      const r = await pool.request().input("token", sql.VarChar(43), token)
        .query(`SELECT ${COLUMNS}, u.display_name FROM dbo.TripInvite i INNER JOIN dbo.AppUser u ON u.user_id = i.owner_user_id WHERE i.token = @token;`);
      return invite(r.recordset[0]) || null;
    },
    async tokensFor(email) {
      const r = await pool.request().input("e", sql.NVarChar(320), email)
        .query("SELECT token FROM dbo.TripInvite WHERE email = @e AND claimed_by IS NULL AND expires_at > SYSUTCDATETIME();");
      return r.recordset.map((x) => x.token);
    },
    async isMember(ownerId, tid, userId) {
      const r = await pool.request().input("o", id, ownerId).input("t", sql.VarChar(24), tid).input("u", id, userId)
        .query("SELECT 1 AS ok FROM dbo.TripShare WHERE owner_user_id = @o AND trip_id = @t AND member_user_id = @u AND status = 'accepted';");
      return r.recordset.length > 0;
    },
    // Uses the invitation once and makes the person a member of the trip, in one transaction. responded_at puts the
    // answer into the organiser's bell; a location the organiser offered is then switched on by their own device.
    async claim(token, userId) {
      const r = await pool.request().input("token", sql.VarChar(43), token).input("u", id, userId)
        .query(`SET NOCOUNT ON; SET XACT_ABORT ON;
          DECLARE @o UNIQUEIDENTIFIER, @t VARCHAR(24), @loc BIT;
          BEGIN TRANSACTION;
          UPDATE dbo.TripInvite SET claimed_by = @u, @o = owner_user_id, @t = trip_id, @loc = owner_location
            WHERE token = @token AND claimed_by IS NULL AND expires_at > SYSUTCDATETIME() AND owner_user_id <> @u;
          IF @o IS NOT NULL
          BEGIN
            UPDATE dbo.TripShare WITH (UPDLOCK, SERIALIZABLE)
              SET owner_location = CASE WHEN status = 'accepted' THEN owner_location ELSE @loc END,
                  responded_at = CASE WHEN status = 'accepted' THEN responded_at ELSE SYSUTCDATETIME() END, status = 'accepted'
              WHERE owner_user_id = @o AND trip_id = @t AND member_user_id = @u;
            IF @@ROWCOUNT = 0
              INSERT INTO dbo.TripShare (owner_user_id, trip_id, member_user_id, status, owner_location, responded_at)
                VALUES (@o, @t, @u, 'accepted', @loc, SYSUTCDATETIME());
          END;
          COMMIT TRANSACTION;
          SELECT CASE WHEN @o IS NULL THEN 0 ELSE 1 END AS claimed;`);
      return Boolean(r.recordset[0]?.claimed);
    },
  };
}

/* ---------- texts ---------- */
const shortDay = (day) => (/^\d{4}-\d{2}-\d{2}/.test(day || "") ? day.slice(0, 10).split("-").reverse().join(".") : "");
function describeTrip(trip) {
  const { day, back } = tripDays(trip);
  const route = [trip.from, trip.to].filter(Boolean).join(" → ");
  return { name: oneLine(trip.title || route, 80), route: oneLine(route, 120), dates: [shortDay(day), shortDay(back)].filter(Boolean).join(" – ") };
}
const tripCard = (trip) => ({ title: trip.name, lines: [trip.route !== trip.name && trip.route, trip.dates] });
/** To someone without an account: the link that adds the trip. */
function inviteEmail({ inviter, trip, link, lang, baseUrl }) {
  const en = lang === "en";
  return {
    subject: en ? `${inviter} invites you to a trip: ${trip.name} - podavo.voyage` : `${inviter} zaprasza Cię do podróży: ${trip.name} - podavo.voyage`,
    ...brandedEmail({
      baseUrl, lang, card: tripCard(trip),
      preheader: en ? "Sign in to see the plan of the trip." : "Zaloguj się, aby zobaczyć plan podróży.",
      title: en ? `${inviter} has shared a trip with you` : `${inviter} udostępnia Ci podróż`,
      paragraphs: [en ? "Open the link and sign in with your Podavo account to see the plan of this trip in podavo.voyage." : "Otwórz link i zaloguj się kontem Podavo, aby zobaczyć plan tej podróży w podavo.voyage."],
      button: { label: en ? "See the trip" : "Zobacz podróż", url: link },
      note: en
        ? [`No Podavo account yet? You can create one for free when you sign in. The link works for ${INVITE_DAYS} days.`, "If you do not know this person, ignore this message."]
        : [`Nie masz jeszcze konta Podavo? Założysz je bezpłatnie przy logowaniu. Link jest ważny ${INVITE_DAYS} dni.`, "Jeśli nie znasz tej osoby, zignoruj tę wiadomość."],
    }),
  };
}
/** To a registered person: the invitation waits in the app, where they accept or decline it. */
function sharedEmail({ inviter, trip, link, lang, baseUrl }) {
  const en = lang === "en";
  return {
    subject: en ? `${inviter} has shared a trip with you: ${trip.name} - podavo.voyage` : `${inviter} udostępnia Ci podróż: ${trip.name} - podavo.voyage`,
    ...brandedEmail({
      baseUrl, lang, card: tripCard(trip),
      preheader: en ? "Accept the invitation to see the plan of the trip." : "Przyjmij zaproszenie, aby zobaczyć plan podróży.",
      title: en ? `${inviter} has shared a trip with you` : `${inviter} udostępnia Ci podróż`,
      paragraphs: [en ? "The invitation is waiting in podavo.voyage. Once you accept it, the trip appears in My trips." : "Zaproszenie czeka w podavo.voyage. Gdy je przyjmiesz, podróż pojawi się w Moich podróżach."],
      button: { label: en ? "See the invitation" : "Zobacz zaproszenie", url: link },
      note: [en ? "If you do not know this person, you can decline the invitation or ignore this message." : "Jeśli nie znasz tej osoby, odrzuć zaproszenie albo zignoruj tę wiadomość."],
    }),
  };
}

/** The page behind the link. view: { state: "open" | "gone", inviter, trip, user, token }. No scripts. */
function invitePage(view, lang = "pl") {
  const L = (pl, en) => (lang === "en" ? en : pl);
  const h = escapeHtml;
  let body;
  if (view.state === "open") {
    const { trip, user } = view;
    body = `<p class="kicker">${L("Zaproszenie do podróży", "Trip invitation")}</p>
      <h1>${h(view.inviter)} ${L("udostępnia Ci podróż", "has shared a trip with you")}</h1>
      <div class="trip"><b>${h(trip.name)}</b>${trip.route && trip.route !== trip.name ? `<span>${h(trip.route)}</span>` : ""}${trip.dates ? `<span>${h(trip.dates)}</span>` : ""}</div>
      ${user
    ? `<form method="post" action="/invite/${h(view.token)}"><button class="go" type="submit">${L("Dodaj do moich podróży", "Add to my trips")}</button></form>
      <p class="note">${L("Zalogowano jako", "Signed in as")} ${h(user.displayName || user.email)}.</p>`
    : `<a class="go" href="/login?returnTo=${encodeURIComponent(`/invite/${view.token}`)}">${L("Zaloguj się i zobacz podróż", "Sign in and see the trip")}</a>
      <p class="note">${L("Nie masz jeszcze konta Podavo? Założysz je bezpłatnie przy logowaniu.", "No Podavo account yet? You can create one for free when you sign in.")}</p>`}`;
  } else {
    body = `<p class="kicker">${L("Zaproszenie do podróży", "Trip invitation")}</p>
      <h1>${L("To zaproszenie już nie działa", "This invitation no longer works")}</h1>
      <p class="note">${L("Link został wykorzystany, wygasł albo organizator go wycofał. Poproś o nowe zaproszenie.", "The link was used, has expired or was withdrawn by the organiser. Ask for a new invitation.")}</p>
      <a class="go" href="/">${L("Przejdź do podavo.voyage", "Go to podavo.voyage")}</a>`;
  }
  return `<!DOCTYPE html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex"><meta name="theme-color" content="#173B70"><title>${L("Zaproszenie do podróży", "Trip invitation")} · podavo.voyage</title>
<link rel="icon" type="image/svg+xml" href="/assets/onward/logos/mark-transparent.svg">
<style>*{box-sizing:border-box}body{margin:0;min-height:100dvh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:24px;padding:24px 16px;background:#F3F7FC;color:#172B45;font:16px/1.5 Archivo,system-ui,sans-serif}
main{width:100%;max-width:440px;padding:28px 24px;background:#fff;border:1px solid #E3EAF3;border-radius:20px;box-shadow:0 12px 32px rgba(23,59,112,.1)}
.kicker{margin:0 0 6px;color:#2060A8;font-size:.85rem;font-weight:700}h1{margin:0 0 18px;color:#173B70;font-size:1.5rem;line-height:1.25;overflow-wrap:anywhere}
.trip{display:flex;flex-direction:column;gap:2px;margin-bottom:20px;padding:14px 16px;border-radius:14px;background:#F3F7FC;overflow-wrap:anywhere}.trip span{color:#52637A;font-size:.92rem}
.go{display:flex;align-items:center;justify-content:center;width:100%;min-height:48px;padding:10px 16px;border:0;border-radius:12px;background:#173B70;color:#fff;font:inherit;font-weight:700;text-decoration:none;cursor:pointer}
.go:hover{background:#2060A8}.go:focus-visible{outline:3px solid #7FB2E8;outline-offset:2px}form{margin:0}.note{margin:14px 0 0;color:#52637A;font-size:.9rem}h1+.note{margin:0 0 20px}</style></head>
<body><img src="/assets/onward/logos/wordmark-on-light.svg" alt="podavo.voyage" width="200" height="28"><main>${body}</main></body></html>`;
}

/* ---------- what the server calls ---------- */
/**
 * repo: createInviteRepo(pool); getFavorites(userId): a person's saved trips; sendEmail({to, subject, text, html});
 * emailEnabled(): whether the server can send e-mail (otherwise the organiser sends the link themselves);
 * sendPush(userIds, message): a notification on the devices that allowed it (src/push.js), in Polish like every push.
 */
function createTripInvites({ repo, getFavorites, sendEmail = null, emailEnabled = () => false, sendPush = null, now = Date.now, log = console }) {
  const searches = rateLimit(120, 60 * 1000, now);
  const invitations = rateLimit(20, 60 * 60 * 1000, now);
  const sharedOnce = rateLimit(1, EMAIL_AGAIN_MS, now);
  const pushedOnce = rateLimit(1, EMAIL_AGAIN_MS, now);

  async function tripOf(ownerId, tid) {
    if (typeof tid !== "string" || !tid || tid.length > 24) return null;
    return (await getFavorites(ownerId)).find((f) => f?.type === "trip" && f.tid === tid) || null;
  }
  const ready = async (work) => {
    try { return await work(); } catch (error) {
      if (missingTable(error)) throw new InviteError(NOT_READY, 503, "invites-off");
      throw error;
    }
  };
  const publicInvite = (i, baseUrl) => ({ token: i.token, email: i.email, offersLocation: i.offersLocation, emailed: Boolean(i.emailedAt), expiresAt: i.expiresAt, link: `${baseUrl}/invite/${i.token}` });

  /** Suggestions while typing: people from one's own trips from the first letter, everyone else from 3 letters, with
   *  their e-mail masked. For a whole address it also says whether it has an account, so the app can offer an invitation. */
  async function people(user, rawQuery) {
    const q = oneLine(rawQuery, 80).toLowerCase();
    if (!q) return { people: [], email: "", registered: false };
    if (!searches(user.id)) throw new InviteError("Zbyt wiele wyszukiwań. Spróbuj ponownie za chwilę.", 429);
    const email = cleanEmail(rawQuery);
    const [found, registered] = await Promise.all([repo.search(user.id, q, 6), email ? repo.isRegistered(email) : false]);
    return {
      people: found.map((p) => ({ id: p.id, name: p.name, contact: p.contact, email: p.email.endsWith(NO_EMAIL_DOMAIN) ? "" : p.contact || p.email === email ? p.email : maskEmail(p.email) })),
      email, registered,
    };
  }

  async function create(user, body, baseUrl) {
    const email = cleanEmail(body?.email);
    if (!email) throw new InviteError("Podaj prawidłowy adres e-mail.", 400);
    const trip = await tripOf(user.id, body?.tid);
    if (!trip) throw new InviteError("Nie znaleziono tej podróży.", 404);
    if (!invitations(user.id)) throw new InviteError("Wysłano już wiele zaproszeń. Spróbuj ponownie za godzinę.", 429);
    return ready(async () => {
      if (await repo.isRegistered(email)) throw new InviteError("Ta osoba ma już konto. Wybierz ją z listy.", 409, "registered");
      if (await repo.countPeople(user.id, trip.tid, email) >= MAX_MEMBERS) throw new InviteError(`Podróż można udostępnić najwyżej ${MAX_MEMBERS} osobom.`, 400);
      const token = crypto.randomBytes(32).toString("base64url");
      const saved = await repo.save({ token, ownerId: user.id, tid: trip.tid, email, offersLocation: body?.withLocation === true });
      const recent = saved.emailedAt && now() - new Date(saved.emailedAt).getTime() < EMAIL_AGAIN_MS;
      let emailed = Boolean(recent);
      if (!recent && sendEmail && emailEnabled()) {
        try {
          const text = inviteEmail({ inviter: oneLine(user.displayName, 60) || "Podavo", trip: describeTrip(trip), link: publicInvite(saved, baseUrl).link, lang: body?.lang === "en" ? "en" : "pl", baseUrl });
          await sendEmail({ to: email, ...text });
          emailed = true;
          await repo.emailed(saved.token);
        } catch (error) { log.error("Trip invitation e-mail failed:", error.message); }
      }
      return { invite: { ...publicInvite(saved, baseUrl), emailed } };
    });
  }

  /** A registered person was added to a trip (FastAPI's answer: member). They get an e-mail and a push while the
   *  invitation waits for their answer, each at most once an hour. Never fails: the share itself is already saved.
   *  Returns whether an e-mail went out. */
  async function notifyShared(user, tid, member, lang, baseUrl) {
    try {
      const trip = member?.status === "pending" ? await tripOf(user.id, tid) : null;
      if (!trip) return false;
      const inviter = oneLine(user.displayName, 60) || "Podavo", about = describeTrip(trip);
      if (sendPush && member.id && pushedOnce(`${user.id}|${tid}|${member.id}`)) {
        sendPush([member.id], { title: `${inviter} udostępnia Ci podróż`, body: `${[about.name, about.dates].filter(Boolean).join(", ")}. Zobacz zaproszenie.`, url: "/my-trips?invites=1", tag: `share:${tid}` })
          .catch((error) => log.error("Shared trip push failed:", error.message));
      }
      const email = cleanEmail(member.email);
      if (!email || email.endsWith(NO_EMAIL_DOMAIN) || !sendEmail || !emailEnabled() || !sharedOnce(`${user.id}|${tid}|${email}`)) return false;
      await sendEmail({ to: email, ...sharedEmail({ inviter, trip: about, link: `${baseUrl}/invites`, lang: lang === "en" ? "en" : "pl", baseUrl }) });
      return true;
    } catch (error) { log.error("Shared trip e-mail failed:", error.message); return false; }
  }

  /** `user` accepted or declined the organiser's invitation: a push to the organiser. Never fails. */
  async function notifyAnswer(user, ownerId, tid, accepted) {
    if (!sendPush) return;
    try {
      const trip = await tripOf(ownerId, tid);
      if (!trip) return;
      const { name, dates } = describeTrip(trip);
      await sendPush([ownerId], { title: `${oneLine(user.displayName, 50) || "Zaproszona osoba"} ${accepted ? "przyjmuje" : "odrzuca"} zaproszenie`, body: [name, dates].filter(Boolean).join(", "),
        url: `/trip?id=${encodeURIComponent(tid)}`, tag: `answer:${tid}:${user.id}` });
    } catch (error) { log.error("Trip answer push failed:", error.message); }
  }
  /** Uses an invitation link for `user` and tells the organiser, without waiting for the push. */
  async function claim(token, user) {
    if (!(await repo.claim(token, user.id))) return false;
    if (sendPush) repo.byToken(token).then((i) => i && notifyAnswer(user, i.ownerId, i.tid, true)).catch((error) => log.error("Trip answer push failed:", error.message));
    return true;
  }

  async function list(user, tid, baseUrl) {
    try { return { invites: (await repo.open(user.id, String(tid || "").slice(0, 24))).map((i) => publicInvite(i, baseUrl)) }; }
    catch (error) { if (missingTable(error)) return { invites: [] }; throw error; }
  }
  async function cancel(user, token) {
    if (TOKEN.test(token || "")) await ready(() => repo.remove(user.id, token));
    return { removed: true };
  }
  /** The organiser changes whether the invited person will see their location. No e-mail goes out. */
  async function setLocation(user, token, offersLocation) {
    if (!TOKEN.test(token || "") || !(await ready(() => repo.setLocation(user.id, token, offersLocation)))) throw new InviteError("Tego zaproszenia już nie ma.", 404, "gone");
    return { offersLocation };
  }

  /** At sign-in: trips this e-mail address was invited to become the person's trips. Never stops the sign-in. */
  async function claimForUser(user) {
    let claimed = 0;
    try {
      const email = cleanEmail(user?.email);
      if (email) for (const token of await repo.tokensFor(email)) if (await claim(token, user)) claimed += 1;
    } catch (error) { if (!missingTable(error)) log.error("Trip invitations at sign-in:", error.message); }
    return claimed;
  }

  /** What the link shows: { state: "open", … }, { state: "member", tid } (already on the trip) or { state: "gone" }. */
  async function view(token, user) {
    if (!TOKEN.test(token || "")) return { state: "gone" };
    const found = await repo.byToken(token).catch((error) => { if (missingTable(error)) return null; throw error; });
    const trip = found && await tripOf(found.ownerId, found.tid);
    if (!trip) return { state: "gone" };
    if (user && (user.id === found.ownerId || await repo.isMember(found.ownerId, found.tid, user.id))) return { state: "member", tid: found.tid };
    if (found.claimedBy || !found.live) return { state: "gone" };
    return { state: "open", token, tid: found.tid, inviter: oneLine(found.ownerName, 60), trip: describeTrip(trip), user };
  }
  async function accept(token, user) {
    const seen = await view(token, user);
    if (seen.state === "open") return (await claim(token, user)) ? { state: "member", tid: seen.tid } : { state: "gone" };
    return seen;
  }

  return { people, create, notifyShared, notifyAnswer, list, cancel, setLocation, claimForUser, view, accept };
}

module.exports = { InviteError, createInviteRepo, createTripInvites, inviteEmail, invitePage, maskEmail, sharedEmail };
