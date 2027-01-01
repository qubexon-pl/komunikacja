"use strict";
/* Zdjęcia z podróży: the cloud copy of trip photos, served by the Node server itself.

   These endpoints used to live only in FastAPI (api/app/routes_user.py), and Node passed /api/photos on to it. The
   Azure deploy ships the Node server alone, so in production nothing answered behind Node, every upload got 503
   "api-offline" and the app showed "Czeka na serwer" for ever. The same API now runs here, with the same answers.

   Storage (PHOTO_STORAGE, as in api/app/config.py):
     adls   Azure Data Lake Storage Gen2 at ADLS_ACCOUNT_URL (https://<account>.dfs.core.windows.net), signed in with the
            app's Managed Identity (AZURE_CLIENT_ID for a user-assigned one). Default when ADLS_ACCOUNT_URL is set.
     local  a folder (LOCAL_PHOTO_DIR, default .cache/photos). Development only.
     off    no cloud copy: the endpoints answer 503 photo-storage-off and the app keeps the photo on the phone.
            Default in Azure (WEBSITE_SITE_NAME set) without ADLS_ACCOUNT_URL, so photos never sit on the app's disk.

   Layout (same as storage.py): u-<user guid>/<trip id>/place-<place id>/<photo id>.<ext>, one ADLS container per user.
   If the identity may not create containers (Storage Blob Data Contributor only on ADLS_FILE_SYSTEM), the photo goes to
   <ADLS_FILE_SYSTEM>/users/u-<user guid>/… instead. Rows are in dbo.TripPhoto (database/schema.sql).

   Previews: the app makes a small JPEG of each photo anyway (for its own grid) and uploads it after the photo
   (PUT /api/photos/<id>/thumb). Other devices show that preview; a photo without one shows an icon, never the photo.

   Whose photo: a photo belongs to the account of the person who added it, and counts towards their space, also when the
   trip is someone else's and only shared with them. Nobody else sees it, not even the trip's organiser, until its owner
   shows it to chosen people with an account (dbo.TripPhotoShare, /api/photos/share). They can look at it and save a
   copy; the owner can take that back, and deleting the photo removes it for everyone. */
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const sql = require("mssql");

const TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/heic": "heic", "image/heif": "heif" };
const MAX_BYTES = 20 * 1024 * 1024;
const CHUNK_BYTES = 4 * 1024 * 1024;
const QUOTA_BYTES = 5 * 1024 ** 3;
const MAX_THUMB_BYTES = 512 * 1024;
const USER_PREFIX = "u-";
const SHARED_USERS_DIR = "users";
const MAX_SHARE_PHOTOS = 200;
const MAX_SHARE_PEOPLE = 20;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class PhotoError extends Error {
  constructor(status, error, extra = {}) { super(error); this.status = status; this.body = { error, ...extra }; }
}

/* ---------- paths ---------- */
function userContainer(userId) {
  const name = USER_PREFIX + String(userId).toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){2,62}$/.test(name)) throw new Error("bad user id for a container name");
  return name;
}
const placeDir = (placeId) => { const safe = String(placeId || "").replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 40); return safe ? `place-${safe}` : "no-place"; };
const photoPath = (userId, tripId, placeId, photoId, ext) => `${userContainer(userId)}/${tripId}/${placeDir(placeId)}/${photoId}.${ext}`;
const thumbPath = (p) => p.replace(/\.[^./]+$/, "") + ".thumb.jpg";

function signatureOk(type, head) {
  if (type === "image/jpeg") return head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
  if (type === "image/png") return head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (type === "image/webp") return head.subarray(0, 4).toString("latin1") === "RIFF" && head.subarray(8, 12).toString("latin1") === "WEBP";
  return head.subarray(4, 8).toString("latin1") === "ftyp"; // HEIC/HEIF
}

/* ---------- storage ---------- */
function createLocalStorage(root) {
  const base = path.resolve(root);
  const file = (p) => {
    const target = path.resolve(base, p);
    if (!target.startsWith(base + path.sep)) throw new Error("bad photo path");
    return target;
  };
  return {
    kind: "local",
    async create(p, contentType, metadata) {
      const f = file(p);
      await fs.promises.mkdir(path.dirname(f), { recursive: true });
      await fs.promises.writeFile(f, Buffer.alloc(0));
      if (metadata) await fs.promises.writeFile(`${f}.meta.json`, JSON.stringify(metadata));
      return p;
    },
    async append(p, offset, data) {
      const fh = await fs.promises.open(file(p), "r+");
      try { await fh.write(data, 0, data.length, offset); await fh.truncate(offset + data.length); } finally { await fh.close(); }
    },
    async flush(p, total) { if ((await fs.promises.stat(file(p))).size !== total) throw new Error("size mismatch"); },
    async get(p) { try { return await fs.promises.readFile(file(p)); } catch (e) { if (e.code === "ENOENT") return null; throw e; } },
    async write(p, data) { const f = file(p); await fs.promises.mkdir(path.dirname(f), { recursive: true }); await fs.promises.writeFile(f, data); },
    async delete(p) { for (const f of [file(p), `${file(p)}.meta.json`]) await fs.promises.rm(f, { force: true }); },
  };
}

// ADLS Gen2 over its REST API with an Entra token (no account keys): https://learn.microsoft.com/rest/api/storageservices/data-lake-storage-gen2
function createAdlsStorage({ accountUrl, legacyFs = "trip-photos", credential, fetchSource = fetch, log = console }) {
  const account = String(accountUrl).replace(/\/+$/, "");
  let token = null;
  const known = new Set();
  let denied = false;

  async function bearer() {
    if (!token || token.expiresOnTimestamp - Date.now() < 5 * 60 * 1000) token = await credential.getToken("https://storage.azure.com/.default");
    return token.token;
  }
  const split = (p) => {
    const i = p.indexOf("/");
    const first = p.slice(0, i);
    return first.startsWith(USER_PREFIX) && i > 0 ? [first, p.slice(i + 1)] : [legacyFs, p];
  };
  const urlOf = (fsName, rel = "") => `${account}/${encodeURIComponent(fsName)}${rel ? "/" + rel.split("/").map(encodeURIComponent).join("/") : ""}`;

  async function call(method, url, { headers = {}, body, ok = [200, 201, 202] } = {}) {
    const res = await fetchSource(url, { method, body, headers: { Authorization: `Bearer ${await bearer()}`, "x-ms-version": "2023-11-03", ...headers } });
    if (!ok.includes(res.status)) {
      const text = await res.text().catch(() => "");
      const error = new Error(`ADLS ${method} ${res.status} ${res.headers.get("x-ms-error-code") || ""} ${text.slice(0, 200)}`.trim());
      error.status = res.status;
      throw error;
    }
    return res;
  }

  async function ensureFs(fsName) {
    if (known.has(fsName)) return true;
    if (denied) return false;
    try {
      await call("PUT", `${urlOf(fsName)}?resource=filesystem`, { ok: [201, 409] });
    } catch (error) {
      if (error.status !== 403) throw error;
      log.warn(`Photos: cannot create container ${fsName} (${error.message}); using ${legacyFs}/${SHARED_USERS_DIR}. ` +
        "Give the app's identity Storage Blob Data Contributor on the storage account for one container per user.");
      denied = true;
      return false;
    }
    known.add(fsName);
    return true;
  }
  async function placed(p) {
    const [fsName] = split(p);
    return fsName === legacyFs || await ensureFs(fsName) ? p : `${SHARED_USERS_DIR}/${p}`;
  }
  const properties = (metadata) => Object.entries(metadata || {}).filter(([, v]) => v)
    .map(([k, v]) => `${k}=${Buffer.from(String(v), "utf8").toString("base64")}`).join(",");

  async function createFile(p, contentType, metadata) {
    const [fsName, rel] = split(p);
    const headers = {};
    if (contentType) headers["x-ms-content-type"] = contentType;
    const props = properties(metadata);
    if (props) headers["x-ms-properties"] = props;
    await call("PUT", `${urlOf(fsName, rel)}?resource=file`, { headers });
  }
  async function append(p, offset, data) {
    const [fsName, rel] = split(p);
    await call("PATCH", `${urlOf(fsName, rel)}?action=append&position=${offset}`, { body: data, headers: { "Content-Type": "application/octet-stream" } });
  }
  async function flush(p, total, contentType) {
    const [fsName, rel] = split(p);
    // A flush without the content type would clear it; metadata is kept.
    await call("PATCH", `${urlOf(fsName, rel)}?action=flush&position=${total}`, { headers: contentType ? { "x-ms-content-type": contentType } : {} });
  }
  return {
    kind: "adls",
    async create(p, contentType, metadata) { p = await placed(p); await createFile(p, contentType, metadata); return p; },
    append,
    flush,
    async get(p) {
      const [fsName, rel] = split(p);
      const res = await call("GET", urlOf(fsName, rel), { ok: [200, 404] });
      return res.status === 404 ? null : Buffer.from(await res.arrayBuffer());
    },
    async write(p, data, contentType) {
      await createFile(p, contentType);
      if (data.length) await append(p, 0, data);
      await flush(p, data.length, contentType);
    },
    async delete(p) {
      const [fsName, rel] = split(p);
      await call("DELETE", urlOf(fsName, rel), { ok: [200, 404] });
    },
  };
}

function photoStorageFromEnv(env = process.env) {
  const wanted = env.PHOTO_STORAGE || (env.ADLS_ACCOUNT_URL ? "adls" : "local");
  // In Azure a "local" store would be the app's own disk, where photos could be lost: off instead.
  const kind = env.WEBSITE_SITE_NAME && wanted !== "adls" ? "off" : wanted;
  if (kind === "off") return null;
  if (kind === "adls") {
    if (!env.ADLS_ACCOUNT_URL) throw new Error("PHOTO_STORAGE=adls needs ADLS_ACCOUNT_URL (https://<account>.dfs.core.windows.net).");
    const { DefaultAzureCredential } = require("@azure/identity");
    const credential = new DefaultAzureCredential(env.AZURE_CLIENT_ID ? { managedIdentityClientId: env.AZURE_CLIENT_ID } : {});
    return createAdlsStorage({ accountUrl: env.ADLS_ACCOUNT_URL, legacyFs: env.ADLS_FILE_SYSTEM || "trip-photos", credential });
  }
  return createLocalStorage(env.LOCAL_PHOTO_DIR || path.resolve(__dirname, "..", ".cache", "photos"));
}

/* ---------- dbo.TripPhoto ---------- */
const COLUMNS = "photo_id, user_id, trip_id, storage_path, content_type, size_bytes, received_bytes, sha256, status, caption, taken_at, created_at";
const iso = (d) => (d instanceof Date ? d.toISOString().replace(/\.\d{3}Z$/, "Z") : d || null);
const rowPhoto = (r) => ({
  id: String(r.photo_id).toLowerCase(), userId: String(r.user_id).toLowerCase(), tripId: r.trip_id, path: r.storage_path,
  contentType: r.content_type, size: Number(r.size_bytes), received: Number(r.received_bytes), sha256: r.sha256, status: r.status,
  caption: r.caption || "", takenAt: iso(r.taken_at), createdAt: iso(r.created_at), placeId: r.place_id || "", placeName: r.place_name || "",
});

function createPhotoRepo(pool) {
  let place = null; // place_id/place_name: added later, left out until the migration has run
  const db = async () => (typeof pool === "function" ? pool() : pool);
  async function columns() {
    if (place === null) {
      const r = await (await db()).request().query("SELECT COL_LENGTH(N'dbo.TripPhoto', N'place_id') AS c;");
      place = r.recordset[0].c !== null;
    }
    return place ? `${COLUMNS}, place_id, place_name` : COLUMNS;
  }
  const req = async () => (await db()).request();
  return {
    async create(p) {
      const cols = await columns();
      const r = (await req())
        .input("id", sql.UniqueIdentifier, p.id).input("user", sql.UniqueIdentifier, p.userId).input("trip", sql.VarChar(24), p.tripId)
        .input("path", sql.NVarChar(400), p.path).input("type", sql.VarChar(40), p.contentType).input("size", sql.BigInt, p.size)
        .input("caption", sql.NVarChar(200), p.caption || null).input("taken", sql.DateTime2(0), p.takenAt || null)
        .input("placeId", sql.VarChar(40), p.placeId || null).input("placeName", sql.NVarChar(160), p.placeName || null);
      await r.query(`INSERT INTO dbo.TripPhoto (photo_id, user_id, trip_id, storage_path, content_type, size_bytes, received_bytes, status, caption, taken_at${cols.includes("place_id") ? ", place_id, place_name" : ""})
        VALUES (@id, @user, @trip, @path, @type, @size, 0, 'uploading', @caption, @taken${cols.includes("place_id") ? ", @placeId, @placeName" : ""});`);
    },
    async get(userId, photoId) {
      const r = await (await req()).input("id", sql.UniqueIdentifier, photoId).input("user", sql.UniqueIdentifier, userId)
        .query(`SELECT ${await columns()} FROM dbo.TripPhoto WHERE photo_id = @id AND user_id = @user;`);
      return r.recordset[0] ? rowPhoto(r.recordset[0]) : null;
    },
    async progress(photoId, received) {
      await (await req()).input("id", sql.UniqueIdentifier, photoId).input("n", sql.BigInt, received)
        .query("UPDATE dbo.TripPhoto SET received_bytes = @n WHERE photo_id = @id;");
    },
    async ready(photoId, sha256) {
      await (await req()).input("id", sql.UniqueIdentifier, photoId).input("sha", sql.Char(64), sha256)
        .query("UPDATE dbo.TripPhoto SET status = 'ready', sha256 = @sha, completed_at = SYSUTCDATETIME() WHERE photo_id = @id;");
    },
    async list(userId, tripId) {
      const r = await (await req()).input("user", sql.UniqueIdentifier, userId).input("trip", sql.VarChar(24), tripId)
        .query(`SELECT ${await columns()} FROM dbo.TripPhoto WHERE user_id = @user AND trip_id = @trip ORDER BY COALESCE(taken_at, created_at);`);
      return r.recordset.map(rowPhoto);
    },
    async all(userId) {
      const r = await (await req()).input("user", sql.UniqueIdentifier, userId)
        .query(`SELECT ${await columns()} FROM dbo.TripPhoto WHERE user_id = @user AND status = 'ready' ORDER BY COALESCE(taken_at, created_at) DESC;`);
      return r.recordset.map(rowPhoto);
    },
    // Every file of the person, unfinished uploads too: deleting the account removes them (src/server.js).
    async paths(userId) {
      const r = await (await req()).input("user", sql.UniqueIdentifier, userId)
        .query("SELECT storage_path FROM dbo.TripPhoto WHERE user_id = @user;");
      return r.recordset.map((row) => row.storage_path);
    },
    async usage(userId) {
      const r = await (await req()).input("user", sql.UniqueIdentifier, userId)
        .query("SELECT COALESCE(SUM(size_bytes), 0) AS used, COUNT(*) AS n FROM dbo.TripPhoto WHERE user_id = @user;");
      return { used: Number(r.recordset[0].used), count: Number(r.recordset[0].n) };
    },
    async remove(userId, photoId) {
      await (await req()).input("id", sql.UniqueIdentifier, photoId).input("user", sql.UniqueIdentifier, userId)
        .query("DELETE FROM dbo.TripPhoto WHERE photo_id = @id AND user_id = @user;");
    },
    // Whether somebody shared this trip with the person and they accepted it.
    async isTripMember(userId, tripId) {
      const r = await (await req()).input("user", sql.UniqueIdentifier, userId).input("trip", sql.VarChar(24), tripId)
        .query("SELECT TOP (1) 1 AS ok FROM dbo.TripShare WHERE member_user_id = @user AND trip_id = @trip AND status = 'accepted';");
      return r.recordset.length > 0;
    },
    /* ----- photos shown to other people (dbo.TripPhotoShare) ----- */
    // Everyone else on these trips (organiser and accepted members), for the trips the person is on.
    async tripPeople(userId, tripIds) {
      const r = await (await req()).input("user", sql.UniqueIdentifier, userId).input("trips", sql.NVarChar(sql.MAX), JSON.stringify(tripIds))
        .query(`WITH trips AS (
            SELECT DISTINCT s.owner_user_id, s.trip_id FROM dbo.TripShare s
            WHERE s.status = 'accepted' AND (s.owner_user_id = @user OR s.member_user_id = @user)
              AND s.trip_id IN (SELECT CONVERT(VARCHAR(24), value) FROM OPENJSON(@trips))),
          people AS (
            SELECT owner_user_id AS uid FROM trips
            UNION SELECT s.member_user_id FROM dbo.TripShare s INNER JOIN trips t ON t.owner_user_id = s.owner_user_id AND t.trip_id = s.trip_id WHERE s.status = 'accepted')
          SELECT u.user_id, u.display_name FROM people p INNER JOIN dbo.AppUser u ON u.user_id = p.uid WHERE u.user_id <> @user ORDER BY u.display_name;`);
      return r.recordset.map((x) => ({ id: String(x.user_id).toLowerCase(), name: x.display_name }));
    },
    // Shows the person's own uploaded photos to registered people. Says how many of each were found.
    async share(userId, photoIds, userIds) {
      const r = await (await req()).input("user", sql.UniqueIdentifier, userId)
        .input("photos", sql.NVarChar(sql.MAX), JSON.stringify(photoIds)).input("people", sql.NVarChar(sql.MAX), JSON.stringify(userIds))
        .query(`SET NOCOUNT ON; SET XACT_ABORT ON;
          DECLARE @p TABLE (id UNIQUEIDENTIFIER PRIMARY KEY);
          DECLARE @u TABLE (id UNIQUEIDENTIFIER PRIMARY KEY);
          INSERT INTO @p SELECT photo_id FROM dbo.TripPhoto WHERE user_id = @user AND status = 'ready'
            AND photo_id IN (SELECT CONVERT(UNIQUEIDENTIFIER, value) FROM OPENJSON(@photos));
          INSERT INTO @u SELECT user_id FROM dbo.AppUser WHERE user_id <> @user
            AND user_id IN (SELECT CONVERT(UNIQUEIDENTIFIER, value) FROM OPENJSON(@people));
          INSERT INTO dbo.TripPhotoShare (photo_id, recipient_user_id)
            SELECT p.id, u.id FROM @p p CROSS JOIN @u u
            WHERE NOT EXISTS (SELECT 1 FROM dbo.TripPhotoShare s WITH (UPDLOCK, HOLDLOCK) WHERE s.photo_id = p.id AND s.recipient_user_id = u.id);
          SELECT (SELECT COUNT(*) FROM @p) AS photos, (SELECT COUNT(*) FROM @u) AS people;`);
      return r.recordset[0];
    },
    async unshare(ownerId, photoId, recipientId) {
      await (await req()).input("owner", sql.UniqueIdentifier, ownerId).input("id", sql.UniqueIdentifier, photoId).input("to", sql.UniqueIdentifier, recipientId)
        .query(`DELETE s FROM dbo.TripPhotoShare s INNER JOIN dbo.TripPhoto p ON p.photo_id = s.photo_id
          WHERE s.photo_id = @id AND s.recipient_user_id = @to AND p.user_id = @owner;`);
    },
    // The person takes a photo somebody showed them off their own list.
    async hideShared(userId, photoId) {
      await (await req()).input("user", sql.UniqueIdentifier, userId).input("id", sql.UniqueIdentifier, photoId)
        .query("DELETE FROM dbo.TripPhotoShare WHERE photo_id = @id AND recipient_user_id = @user;");
    },
    async getShared(userId, photoId) {
      const cols = (await columns()).split(", ").map((c) => `p.${c}`).join(", ");
      const r = await (await req()).input("id", sql.UniqueIdentifier, photoId).input("user", sql.UniqueIdentifier, userId)
        .query(`SELECT ${cols} FROM dbo.TripPhoto p INNER JOIN dbo.TripPhotoShare s ON s.photo_id = p.photo_id
          WHERE p.photo_id = @id AND s.recipient_user_id = @user AND p.status = 'ready';`);
      return r.recordset[0] ? rowPhoto(r.recordset[0]) : null;
    },
    // Photos other people show to this person.
    async sharedWithMe(userId) {
      const cols = (await columns()).split(", ").map((c) => `p.${c}`).join(", ");
      const r = await (await req()).input("user", sql.UniqueIdentifier, userId)
        .query(`SELECT ${cols}, u.display_name AS owner_name, s.created_at AS shared_at FROM dbo.TripPhotoShare s
          INNER JOIN dbo.TripPhoto p ON p.photo_id = s.photo_id INNER JOIN dbo.AppUser u ON u.user_id = p.user_id
          WHERE s.recipient_user_id = @user AND p.status = 'ready' ORDER BY COALESCE(p.taken_at, p.created_at) DESC;`);
      return r.recordset.map((x) => ({ ...rowPhoto(x), ownerName: x.owner_name, sharedAt: iso(x.shared_at) }));
    },
    // Who sees the person's own photos: [{ photoId, id, name }].
    async sharedByMe(userId) {
      const r = await (await req()).input("user", sql.UniqueIdentifier, userId)
        .query(`SELECT s.photo_id, u.user_id, u.display_name FROM dbo.TripPhotoShare s
          INNER JOIN dbo.TripPhoto p ON p.photo_id = s.photo_id INNER JOIN dbo.AppUser u ON u.user_id = s.recipient_user_id
          WHERE p.user_id = @user ORDER BY u.display_name;`);
      return r.recordset.map((x) => ({ photoId: String(x.photo_id).toLowerCase(), id: String(x.user_id).toLowerCase(), name: x.display_name }));
    },
  };
}

/* ---------- the API ---------- */
const publicPhoto = (p) => ({ id: p.id, tripId: p.tripId, contentType: p.contentType, size: p.size, received: p.received, status: p.status,
  caption: p.caption, takenAt: p.takenAt, createdAt: p.createdAt, placeId: p.placeId || "", placeName: p.placeName || "" });
const missingTable = (error) => /Invalid object name|Invalid column name/i.test(error?.message || "");
const gb = (n) => `${(n / 1024 ** 3).toFixed(1)} GB`.replace(".", ",");

function createPhotoApi({ repo, storage, getFavorites, readBody, quota = QUOTA_BYTES, maxBytes = MAX_BYTES, chunkBytes = CHUNK_BYTES, log = console, now = Date.now }) {
  const chunkTimes = new Map(); // user -> recent chunk times: at most 120 chunks a minute (about 480 MB)
  const takeChunk = (userId) => {
    const t = now();
    const recent = (chunkTimes.get(userId) || []).filter((x) => t - x < 60000);
    if (recent.length >= 120) { chunkTimes.set(userId, recent); return false; }
    recent.push(t); chunkTimes.set(userId, recent); return true;
  };
  const store = () => {
    if (!storage) throw new PhotoError(503, "Kopia w chmurze jest chwilowo niedostępna.", { code: "photo-storage-off" });
    return storage;
  };
  async function owned(user, id) {
    if (!UUID.test(id || "")) throw new PhotoError(404, "Nie znaleziono zdjęcia.");
    const photo = await repo.get(user.id, id.toLowerCase());
    if (!photo) throw new PhotoError(404, "Nie znaleziono zdjęcia.");
    return photo;
  }
  // A photo the person may look at: their own, or one its owner shows to them.
  async function viewable(user, id) {
    if (!UUID.test(id || "")) throw new PhotoError(404, "Nie znaleziono zdjęcia.");
    const own = await repo.get(user.id, id.toLowerCase());
    if (own) return own;
    const shared = await repo.getShared(user.id, id.toLowerCase()).catch((error) => { if (missingTable(error)) return null; throw error; });
    if (!shared) throw new PhotoError(404, "Nie znaleziono zdjęcia.");
    return { ...shared, shared: true };
  }
  const idList = (value, max) => {
    const ids = [...new Set((Array.isArray(value) ? value : []).map((x) => String(x).toLowerCase()))];
    return ids.length && ids.length <= max && ids.every((x) => UUID.test(x)) ? ids : null;
  };
  async function jsonBody(req, limit) {
    const raw = await readBody(req, limit);
    try { return JSON.parse(raw.toString("utf8") || "{}"); } catch { throw new PhotoError(400, "Nieprawidłowe dane."); }
  }
  async function usage(user) { const u = await repo.usage(user.id); return { used: u.used, limit: quota, count: u.count }; }

  const routes = {
    async start(req, user) {
      const st = store();
      const body = await jsonBody(req, 8 * 1024);
      const { tripId, contentType, size } = body;
      const trips = new Set((await getFavorites(user.id)).filter((f) => f && f.type === "trip" && f.tid).map((f) => f.tid));
      // The person's own trip, or one shared with them: the photo is theirs in both cases.
      const known = typeof tripId === "string" && tripId.length <= 24 && (trips.has(tripId) || await repo.isTripMember(user.id, tripId));
      if (!known) throw new PhotoError(404, "Nie znaleziono tej podróży.", { code: "trip-not-found" });
      if (!TYPES[contentType]) throw new PhotoError(415, "Dozwolone są zdjęcia JPEG, PNG, WebP i HEIC.");
      if (!Number.isInteger(size) || size <= 0 || size > maxBytes) throw new PhotoError(413, `Zdjęcie może mieć najwyżej ${Math.floor(maxBytes / 1024 / 1024)} MB.`);
      const { used } = await repo.usage(user.id);
      if (used + size > quota) {
        throw new PhotoError(413, `Brak miejsca w chmurze: wykorzystano ${gb(used)} z ${gb(quota)}. Usuń niepotrzebne zdjęcia w Konto → Twoje zdjęcia. Zdjęcie zostaje w telefonie.`,
          { code: "photo-quota", used, limit: quota });
      }
      let takenAt = null;
      if (body.takenAt) { const d = new Date(body.takenAt); if (!Number.isNaN(d.getTime())) takenAt = d; }
      const id = crypto.randomUUID();
      const placeId = String(body.placeId || "").trim().slice(0, 40);
      const placeName = String(body.placeName || "").trim().slice(0, 160);
      const photo = { id, userId: user.id, tripId, contentType, size, caption: String(body.caption || "").trim().slice(0, 200), takenAt, placeId, placeName,
        path: photoPath(user.id, tripId, placeId, id, TYPES[contentType]) };
      const metadata = { photo_id: id, trip_id: tripId, place_id: placeId, place_name: placeName, taken_at: takenAt ? takenAt.toISOString() : "" };
      try {
        photo.path = (await st.create(photo.path, contentType, metadata)) || photo.path;
      } catch (error) {
        log.error("Photos: storage refused a new photo:", error.message);
        throw new PhotoError(503, "Kopia w chmurze jest chwilowo niedostępna.", { code: "photo-storage-error" });
      }
      await repo.create(photo);
      return [201, { photo: publicPhoto({ ...photo, received: 0, status: "uploading", takenAt: body.takenAt || null, createdAt: null }), chunkSize: chunkBytes }];
    },
    async chunk(req, user, id) {
      const st = store();
      if (!takeChunk(user.id)) throw new PhotoError(429, "Zbyt wiele przesyłanych części. Spróbuj ponownie później.");
      let photo = await owned(user, id);
      if (photo.status === "ready") return [200, { photo: publicPhoto(photo) }];
      if (Number(req.headers["content-length"] || 0) > chunkBytes) throw new PhotoError(413, "Za duża część pliku.");
      const offset = Number(req.headers["upload-offset"]);
      if (req.headers["upload-offset"] === undefined || !Number.isInteger(offset)) throw new PhotoError(400, "Brak nagłówka Upload-Offset.");
      if (offset !== photo.received) throw new PhotoError(409, "Wznów od innego miejsca.", { received: photo.received });
      const data = await readBody(req, chunkBytes);
      if (!data.length || offset + data.length > photo.size) throw new PhotoError(400, "Nieprawidłowa część pliku.");
      if (offset === 0 && !signatureOk(photo.contentType, data.subarray(0, 16))) throw new PhotoError(415, "Plik nie jest zdjęciem zadeklarowanego typu.");
      await st.append(photo.path, offset, data);
      const received = offset + data.length;
      await repo.progress(photo.id, received);
      if (received === photo.size) {
        await st.flush(photo.path, received, photo.contentType);
        const whole = await st.get(photo.path);
        await repo.ready(photo.id, crypto.createHash("sha256").update(whole || Buffer.alloc(0)).digest("hex"));
        photo = { ...photo, status: "ready" };
      }
      return [200, { photo: publicPhoto({ ...photo, received }) }];
    },
    async putThumb(req, user, id) {
      const st = store();
      const photo = await owned(user, id);
      const data = await readBody(req, MAX_THUMB_BYTES);
      if (!data.length || !signatureOk("image/jpeg", data.subarray(0, 3))) throw new PhotoError(415, "Podgląd musi być plikiem JPEG.");
      await st.write(thumbPath(photo.path), data, "image/jpeg");
      return [200, { saved: true }];
    },
    async share(req, user) {
      const body = await jsonBody(req, 32 * 1024);
      const photoIds = idList(body.photoIds, MAX_SHARE_PHOTOS), userIds = idList(body.userIds, MAX_SHARE_PEOPLE);
      if (!photoIds || !userIds) throw new PhotoError(400, `Wybierz od 1 do ${MAX_SHARE_PHOTOS} zdjęć i od 1 do ${MAX_SHARE_PEOPLE} osób.`);
      const done = await repo.share(user.id, photoIds, userIds);
      if (!done.photos) throw new PhotoError(404, "Nie znaleziono zdjęcia.");
      if (!done.people) throw new PhotoError(404, "Zdjęcia można udostępnić tylko osobom z kontem Podavo.", { code: "no-account" });
      return [200, { photos: done.photos, people: done.people }];
    },
    async shared(user) {
      try {
        const [photos, mine] = await Promise.all([repo.sharedWithMe(user.id), repo.sharedByMe(user.id)]);
        const by = {};
        for (const x of mine) (by[x.photoId] ||= []).push({ id: x.id, name: x.name });
        return [200, { photos: photos.map((p) => ({ ...publicPhoto(p), ownerId: p.userId, ownerName: p.ownerName, sharedAt: p.sharedAt })), mine: by }];
      } catch (error) {
        if (missingTable(error)) return [200, { photos: [], mine: {} }]; // before the migration nothing is shared yet
        throw error;
      }
    },
  };

  // Answers one /api/photos… request of a signed-in user. Returns false when the path is not a photo endpoint.
  handle.storage = storage ? storage.kind : "off";
  handle.allOf = async (userId) => (storage ? (await repo.all(userId)).map(publicPhoto) : []);
  handle.filesOf = async (userId) => {
    try { return await repo.paths(userId); } catch (error) { if (missingTable(error)) return []; throw error; }
  };
  // The account is already gone when this runs, so a file that cannot be deleted is logged for removal by hand.
  handle.deleteFiles = async (paths) => {
    for (const p of paths) {
      try {
        if (!storage) throw new Error("storage is off");
        await storage.delete(p);
        await storage.delete(thumbPath(p)).catch(() => {});
      } catch (error) { log.error(`Photos: file ${p} of a deleted account is left in storage: ${error.message}`); }
    }
  };
  return handle;
  async function handle(req, res, segments, url, user, send) {
    const [, , a, b] = segments; // api, photos, a, b
    const method = req.method;
    try {
      let out = null;
      if (segments.length === 2 && method === "POST") out = await routes.start(req, user);
      else if (segments.length === 2 && method === "GET") {
        const tripId = String(url.searchParams.get("tripId") || "").slice(0, 24);
        out = [200, { photos: (await repo.list(user.id, tripId)).map(publicPhoto) }];
      } else if (segments.length === 3 && a === "library" && method === "GET") {
        out = [200, { photos: (await repo.all(user.id)).map(publicPhoto), usage: await usage(user) }];
      } else if (segments.length === 3 && a === "usage" && method === "GET") out = [200, { usage: await usage(user) }];
      else if (segments.length === 3 && a === "shared" && method === "GET") out = await routes.shared(user);
      else if (segments.length === 3 && a === "share" && method === "POST") out = await routes.share(req, user);
      else if (segments.length === 3 && a === "people" && method === "GET") {
        const trips = String(url.searchParams.get("trips") || "").split(",").filter((x) => x && x.length <= 24).slice(0, 20);
        out = [200, { people: trips.length ? await repo.tripPeople(user.id, trips) : [] }];
      } else if (segments.length === 5 && b === "shares" && method === "DELETE") {
        // /shares/me: a photo shown to me leaves my list; /shares/<person>: that person no longer sees my photo.
        if (!UUID.test(a) || (segments[4] !== "me" && !UUID.test(segments[4]))) throw new PhotoError(404, "Nie znaleziono zdjęcia.");
        if (segments[4] === "me") await repo.hideShared(user.id, a.toLowerCase());
        else await repo.unshare(user.id, a.toLowerCase(), segments[4].toLowerCase());
        out = [200, { removed: true }];
      }
      else if (segments.length === 3 && method === "GET") out = [200, { photo: publicPhoto(await owned(user, a)) }];
      else if (segments.length === 3 && method === "DELETE") {
        const photo = await owned(user, a);
        if (storage) {
          await storage.delete(photo.path); // the file first, so it is never left behind without its row
          await storage.delete(thumbPath(photo.path)).catch(() => {});
        } else {
          // Storage off: the photo cannot be shown, but the person must still be able to remove it from the list.
          log.warn(`Photos: storage off, removed the row of ${photo.id}; its file ${photo.path} (if any) is left in storage.`);
        }
        await repo.remove(user.id, photo.id);
        out = [200, { deleted: true }];
      } else if (segments.length === 4 && b === "content" && method === "PUT") out = await routes.chunk(req, user, a);
      else if (segments.length === 4 && b === "thumb" && method === "PUT") out = await routes.putThumb(req, user, a);
      else if (segments.length === 4 && (b === "file" || b === "thumb") && method === "GET") {
        const photo = await viewable(user, a);
        if (photo.status !== "ready") throw new PhotoError(409, "Zdjęcie nie zostało jeszcze przesłane.");
        const data = await store().get(b === "file" ? photo.path : thumbPath(photo.path));
        if (!data) {
          if (b === "thumb") throw new PhotoError(404, "Brak podglądu tego zdjęcia.", { code: "thumb-unavailable" });
          throw new PhotoError(404, "Nie znaleziono zdjęcia.");
        }
        res.writeHead(200, {
          "Content-Type": b === "file" ? photo.contentType : "image/jpeg", "Content-Length": data.length, "X-Content-Type-Options": "nosniff",
          // A photo of someone else is asked for again each time: its owner can stop showing it.
          "Cache-Control": photo.shared ? "private, no-store" : b === "file" ? "private, max-age=86400" : "private, max-age=2592000, immutable",
          ...(b === "file" ? { "Content-Disposition": "inline" } : {}),
        });
        res.end(data);
        return true;
      } else return false;
      send(res, out[0], out[1]);
    } catch (error) {
      if (error instanceof PhotoError) { send(res, error.status, error.body); return true; }
      if (error.statusCode === 413) { send(res, 413, { error: "Za dużo danych." }); return true; }
      if (/TripPhotoShare/i.test(error.message || "") && missingTable(error)) {
        send(res, 503, { error: "Udostępnianie zdjęć nie jest jeszcze włączone na serwerze (uruchom migrację bazy).", code: "photo-share-db-missing" });
        return true;
      }
      if (missingTable(error)) {
        log.error("Photos: database table missing:", error.message);
        send(res, 503, { error: "Kopia w chmurze nie jest jeszcze włączona na serwerze (brak tabeli zdjęć – uruchom migrację bazy).", code: "photo-db-missing" });
        return true;
      }
      log.error("Photos:", error.message);
      send(res, 503, { error: "Kopia w chmurze jest chwilowo niedostępna.", code: "photo-storage-error" });
    }
    return true;
  };
}

module.exports = { createPhotoApi, createPhotoRepo, createLocalStorage, createAdlsStorage, photoStorageFromEnv, photoPath, thumbPath, signatureOk, CHUNK_BYTES };
