"""The signed-in user's own data: favourites (incl. saved trips), preferences and trip photos.

Authorization is always server-side: every query is filtered by the session's user id, and a photo can only be
attached to a trip that is in that user's own saved trips.
"""
from __future__ import annotations

import hashlib
import json
import logging
import uuid
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import Response, StreamingResponse
from starlette.concurrency import run_in_threadpool

from .deps import require_user
from .favorites import normalize_favorites, trip_ids
from .storage import photo_metadata, photo_path
from .thumbs import make_thumb, thumb_path

log = logging.getLogger("podavo.photos")

router = APIRouter(prefix="/api")
MAX_FAVORITES_BYTES = 512 * 1024
MAX_PREFERENCES_BYTES = 64 * 1024
TYPES = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/heic": "heic", "image/heif": "heif"}


async def _json(request: Request, limit: int):
    raw = await request.body()
    if len(raw) > limit:
        raise HTTPException(413, "Za dużo danych.")
    try:
        return json.loads(raw or b"{}")
    except ValueError:
        raise HTTPException(400, "Nieprawidłowe dane.")


@router.get("/favorites")
def get_favorites(request: Request, user: dict = Depends(require_user)):
    return {"favorites": request.app.state.repo.favorites(user["id"])}


@router.put("/favorites")
async def put_favorites(request: Request, user: dict = Depends(require_user)):
    body = await _json(request, MAX_FAVORITES_BYTES)
    saved = normalize_favorites(body.get("favorites") if isinstance(body, dict) else None)
    request.app.state.repo.save_favorites(user["id"], saved)
    return {"favorites": saved}


@router.get("/preferences")
def get_preferences(request: Request, user: dict = Depends(require_user)):
    return {"preferences": request.app.state.repo.preferences(user["id"])}


@router.put("/preferences")
async def put_preferences(request: Request, user: dict = Depends(require_user)):
    body = await _json(request, MAX_PREFERENCES_BYTES)
    preferences = body.get("preferences", {}) if isinstance(body, dict) else None
    if not isinstance(preferences, dict):
        raise HTTPException(400, "Nieprawidłowe ustawienia.")
    request.app.state.repo.save_preferences(user["id"], preferences)
    return {"saved": True}


# ---------- photos ----------

def _public_photo(photo: dict) -> dict:
    return {k: photo[k] for k in ("id", "tripId", "contentType", "size", "received", "status", "caption", "takenAt", "createdAt")} | {
        "placeId": photo.get("placeId") or "", "placeName": photo.get("placeName") or ""}


def _signature_ok(content_type: str, head: bytes) -> bool:
    """The first bytes must really be the declared image type, so nothing else can be stored as a photo."""
    if content_type == "image/jpeg":
        return head[:3] == b"\xff\xd8\xff"
    if content_type == "image/png":
        return head[:8] == b"\x89PNG\r\n\x1a\n"
    if content_type == "image/webp":
        return head[:4] == b"RIFF" and head[8:12] == b"WEBP"
    return head[4:8] == b"ftyp"  # HEIC/HEIF (ISO base media)


def _storage(request: Request):
    """The photo store; 503 when it is off, so the app keeps the photo on the device and retries later."""
    storage = request.app.state.storage
    if storage is None:
        raise HTTPException(503, {"error": "Kopia w chmurze jest chwilowo niedostępna.", "code": "photo-storage-off"})
    return storage


def _owned(request: Request, user: dict, photo_id: str) -> dict:
    try:
        photo_id = str(uuid.UUID(photo_id))
    except ValueError:
        raise HTTPException(404, "Nie znaleziono zdjęcia.")
    photo = request.app.state.repo.photo(user["id"], photo_id)
    if not photo:
        raise HTTPException(404, "Nie znaleziono zdjęcia.")
    return photo


@router.post("/photos", status_code=201)
async def start_photo(request: Request, user: dict = Depends(require_user)):
    settings, repo = request.app.state.settings, request.app.state.repo
    storage = _storage(request)
    body = await _json(request, 8 * 1024)
    trip_id, content_type, size = body.get("tripId"), body.get("contentType"), body.get("size")
    if not isinstance(trip_id, str) or trip_id not in trip_ids(repo.favorites(user["id"])):
        raise HTTPException(404, {"error": "Nie znaleziono tej podróży.", "code": "trip-not-found"})
    if content_type not in TYPES:
        raise HTTPException(415, "Dozwolone są zdjęcia JPEG, PNG, WebP i HEIC.")
    if not isinstance(size, int) or isinstance(size, bool) or not 0 < size <= settings.photo_max_bytes:
        raise HTTPException(413, f"Zdjęcie może mieć najwyżej {settings.photo_max_bytes // (1024 * 1024)} MB.")
    used, _ = repo.photo_usage(user["id"])
    if used + size > settings.photo_quota_bytes:
        raise HTTPException(413, {"error": f"Brak miejsca w chmurze: wykorzystano {_gb(used)} z {_gb(settings.photo_quota_bytes)}. "
                                           "Usuń niepotrzebne zdjęcia w Konto → Twoje zdjęcia. Zdjęcie zostaje w telefonie.",
                                  "code": "photo-quota", "used": used, "limit": settings.photo_quota_bytes})
    taken = body.get("takenAt")
    try:
        taken_at = datetime.fromisoformat(str(taken).replace("Z", "+00:00")).replace(tzinfo=None) if taken else None
    except ValueError:
        taken_at = None
    photo_id = str(uuid.uuid4())
    # The Plan zwiedzania place the photo belongs to (its id in the plan and its name, for grouping).
    place_id, place_name = str(body.get("placeId") or "").strip()[:40], str(body.get("placeName") or "").strip()[:160]
    photo = {"id": photo_id, "userId": user["id"], "tripId": trip_id,
             # The user's own container, the trip's directory, the place's directory (see storage.py).
             "path": photo_path(user["id"], trip_id, place_id, photo_id, TYPES[content_type]),
             "contentType": content_type, "size": size, "caption": str(body.get("caption") or "").strip()[:200], "takenAt": taken_at,
             "placeId": place_id, "placeName": place_name}
    try:
        # The store may put the file elsewhere (see AdlsStorage._placed); keep the path it really used.
        photo["path"] = storage.create(photo["path"], content_type, photo_metadata(photo)) or photo["path"]
    except Exception:
        log.exception("Photo storage refused a new photo for user %s", user["id"])
        raise HTTPException(503, {"error": "Kopia w chmurze jest chwilowo niedostępna.", "code": "photo-storage-error"})
    repo.create_photo(photo)
    return {"photo": _public_photo({**photo, "received": 0, "status": "uploading", "takenAt": taken, "createdAt": None}),
            "chunkSize": settings.photo_chunk_bytes}


def _gb(n: int) -> str:
    return f"{n / 1024 ** 3:.1f} GB".replace(".", ",")


def _usage(request: Request, user: dict) -> dict:
    used, count = request.app.state.repo.photo_usage(user["id"])
    return {"used": used, "limit": request.app.state.settings.photo_quota_bytes, "count": count}


# Declared before /photos/{photo_id}, which would otherwise take "library" and "usage" as photo ids.
@router.get("/photos/library")
def photo_library(request: Request, user: dict = Depends(require_user)):
    """Konto → Twoje zdjęcia: the cloud photos of every trip and how much of the space they take."""
    return {"photos": [_public_photo(p) for p in request.app.state.repo.all_photos(user["id"])], "usage": _usage(request, user)}


@router.get("/photos/usage")
def photo_usage(request: Request, user: dict = Depends(require_user)):
    return {"usage": _usage(request, user)}


@router.get("/photos")
def list_photos(request: Request, tripId: str, user: dict = Depends(require_user)):
    return {"photos": [_public_photo(p) for p in request.app.state.repo.photos(user["id"], tripId[:24])]}


@router.get("/photos/{photo_id}")
def photo_status(request: Request, photo_id: str, user: dict = Depends(require_user)):
    return {"photo": _public_photo(_owned(request, user, photo_id))}


@router.put("/photos/{photo_id}/content")
async def upload_chunk(request: Request, photo_id: str, user: dict = Depends(require_user)):
    """One chunk at the offset in Upload-Offset. A chunk at the wrong offset gets 409 with the offset to resume from."""
    settings, repo, storage = request.app.state.settings, request.app.state.repo, _storage(request)
    if not request.app.state.upload_chunks.take(user["id"]):
        raise HTTPException(429, "Zbyt wiele przesyłanych części. Spróbuj ponownie później.")
    photo = _owned(request, user, photo_id)
    if photo["status"] == "ready":
        return {"photo": _public_photo(photo)}
    declared = int(request.headers.get("content-length") or 0)
    if declared > settings.photo_chunk_bytes:
        raise HTTPException(413, "Za duża część pliku.")
    try:
        offset = int(request.headers.get("upload-offset", ""))
    except ValueError:
        raise HTTPException(400, "Brak nagłówka Upload-Offset.")
    if offset != photo["received"]:
        raise HTTPException(409, {"error": "Wznów od innego miejsca.", "received": photo["received"]})
    data = await request.body()
    if not data or len(data) > settings.photo_chunk_bytes or offset + len(data) > photo["size"]:
        raise HTTPException(400, "Nieprawidłowa część pliku.")
    if offset == 0 and not _signature_ok(photo["contentType"], data[:16]):
        raise HTTPException(415, "Plik nie jest zdjęciem zadeklarowanego typu.")
    storage.append(photo["path"], offset, data)
    received = offset + len(data)
    repo.photo_progress(photo["id"], received)
    if received == photo["size"]:
        storage.flush(photo["path"], received, photo["contentType"])
        whole = b"".join(storage.read(photo["path"]))
        repo.photo_ready(photo["id"], hashlib.sha256(whole).hexdigest())
        photo = {**photo, "status": "ready"}
        # The preview photo grids show (a few dozen KB instead of the photo). Off the event loop: decoding takes a moment.
        # If it fails the photo is still saved; the preview is made again on its first request.
        try:
            thumb = await run_in_threadpool(make_thumb, whole)
            if thumb:
                await run_in_threadpool(storage.write, thumb_path(photo["path"]), thumb, "image/jpeg")
        except Exception:
            pass
    return {"photo": _public_photo({**photo, "received": received})}


@router.get("/photos/{photo_id}/file")
def photo_file(request: Request, photo_id: str, user: dict = Depends(require_user)):
    photo = _owned(request, user, photo_id)
    if photo["status"] != "ready":
        raise HTTPException(409, "Zdjęcie nie zostało jeszcze przesłane.")
    return StreamingResponse(_storage(request).read(photo["path"]), media_type=photo["contentType"], headers={
        "Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff", "Content-Disposition": "inline"})


@router.get("/photos/{photo_id}/thumb")
def photo_thumb(request: Request, photo_id: str, user: dict = Depends(require_user)):
    """The small preview (see thumbs.py). Photos from before previews get theirs made now, once. Never the photo itself:
    when no preview can be made the answer is 404 thumb-unavailable and the app shows an icon."""
    photo = _owned(request, user, photo_id)
    if photo["status"] != "ready":
        raise HTTPException(409, "Zdjęcie nie zostało jeszcze przesłane.")
    storage, path = _storage(request), thumb_path(photo["path"])
    data = storage.get(path)
    if data is None:
        original = storage.get(photo["path"])
        data = make_thumb(original) if original else None
        if data is None:
            raise HTTPException(404, {"error": "Brak podglądu tego zdjęcia.", "code": "thumb-unavailable"})
        try:
            storage.write(path, data, "image/jpeg")
        except Exception:
            pass
    # A photo id never gets other content, so the preview can be kept for long.
    return Response(data, media_type="image/jpeg", headers={
        "Cache-Control": "private, max-age=2592000, immutable", "X-Content-Type-Options": "nosniff"})


@router.delete("/photos/{photo_id}")
def delete_photo(request: Request, photo_id: str, user: dict = Depends(require_user)):
    photo = _owned(request, user, photo_id)
    storage = _storage(request)  # before the row goes, so the file is never left behind
    request.app.state.repo.delete_photo(user["id"], photo["id"])
    storage.delete(photo["path"])
    storage.delete(thumb_path(photo["path"]))
    return {"deleted": True}
