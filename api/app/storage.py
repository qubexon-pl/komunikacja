"""Private photo storage: Azure Data Lake Storage Gen2 in Azure, a local folder in development.

Layout (one container per user, one directory per trip, one per sightseeing place):

    u-<user guid>/<trip id>/place-<place id>/<photo id>.<ext>
    u-<user guid>/<trip id>/no-place/<photo id>.<ext>

The first path segment is the ADLS container (file system), created on the user's first photo. Every file also
carries metadata (photo, trip, place id and name, taken at), so a photo can be tied back to its place in the trip plan
from the storage alone; dbo.TripPhoto keeps the same link (place_id, place_name) for the app.
Paths written before this layout (<user guid>/<trip id>/<photo id>.<ext>) live in the shared file system
ADLS_FILE_SYSTEM and are still read and deleted there.

Uploads are resumable: the client sends chunks at explicit offsets, the server appends them and records how many
bytes arrived (dbo.TripPhoto.received_bytes); after a dropped connection the client asks for that number and continues.
ADLS keeps appended-but-unflushed data, and the file becomes readable only after the final flush.
Access to ADLS uses the API app's Managed Identity (Storage Blob Data Contributor on the account, so it can create the
users' containers) — no keys. When the identity has the role only on ADLS_FILE_SYSTEM (the original setup), creating a
user's container is refused (403); the photo then goes to that shared file system as users/u-<user guid>/<trip id>/…,
the same layout one level down, so uploads keep working until the role is widened to the account. In Azure the account accepts traffic only through its private endpoint: the API app
reaches it over VNet integration, and public network access is disabled.
"""
from __future__ import annotations

import json
import logging
import os
import re
from pathlib import Path
from typing import Iterator, Protocol
from urllib.parse import quote

from .config import Settings

USER_CONTAINER_PREFIX = "u-"
# Directory in ADLS_FILE_SYSTEM for user photos when the API may not create per-user containers.
SHARED_USERS_DIR = "users"
log = logging.getLogger("podavo.photos")
# Container names: 3-63 characters, lowercase letters, digits and single hyphens.
_CONTAINER = re.compile(r"^[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){2,62}$")
_UNSAFE = re.compile(r"[^A-Za-z0-9_-]")


def user_container(user_id: str) -> str:
    name = USER_CONTAINER_PREFIX + str(user_id).lower()
    if not _CONTAINER.match(name):
        raise ValueError("bad user id for a container name")
    return name


def place_dir(place_id: str) -> str:
    """Directory of a plan place inside the trip directory. The exact id stays in SQL and in the file's metadata."""
    safe = _UNSAFE.sub("_", place_id or "")[:40]
    return f"place-{safe}" if safe else "no-place"


def photo_path(user_id: str, trip_id: str, place_id: str, photo_id: str, ext: str) -> str:
    return f"{user_container(user_id)}/{trip_id}/{place_dir(place_id)}/{photo_id}.{ext}"


def photo_metadata(photo: dict) -> dict[str, str]:
    """Blob metadata travels in HTTP headers, which are ASCII only: free text (the place name) is percent-encoded."""
    taken = photo.get("takenAt")
    return {k: v for k, v in {
        "photo_id": photo["id"],
        "trip_id": photo["tripId"],
        "place_id": quote(photo.get("placeId") or "", safe=""),
        "place_name": quote(photo.get("placeName") or "", safe=""),
        "taken_at": taken.isoformat() if hasattr(taken, "isoformat") else str(taken or ""),
    }.items() if v}


class PhotoStorage(Protocol):
    def create(self, path: str, content_type: str = "", metadata: dict[str, str] | None = None) -> str: ...
    def append(self, path: str, offset: int, data: bytes) -> None: ...
    def flush(self, path: str, total: int, content_type: str = "") -> None: ...
    def read(self, path: str) -> Iterator[bytes]: ...
    def get(self, path: str) -> bytes | None: ...
    def write(self, path: str, data: bytes, content_type: str = "") -> None: ...
    def delete(self, path: str) -> None: ...


class LocalStorage:
    """Development: the same layout as folders; metadata next to the photo as <file>.meta.json."""

    def __init__(self, root: str):
        self.root = Path(root).resolve()
        self.root.mkdir(parents=True, exist_ok=True)

    def _file(self, path: str) -> Path:
        target = (self.root / path).resolve()
        if self.root not in target.parents:
            raise ValueError("bad photo path")
        return target

    def create(self, path: str, content_type: str = "", metadata: dict[str, str] | None = None) -> str:
        f = self._file(path)
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_bytes(b"")
        if metadata:
            f.with_name(f.name + ".meta.json").write_text(json.dumps(metadata), encoding="utf-8")
        return path

    def metadata(self, path: str) -> dict[str, str]:
        meta = self._file(path).with_name(Path(path).name + ".meta.json")
        return json.loads(meta.read_text(encoding="utf-8")) if meta.exists() else {}

    def append(self, path: str, offset: int, data: bytes) -> None:
        with open(self._file(path), "r+b") as fh:
            fh.seek(offset)
            fh.write(data)
            fh.truncate(offset + len(data))

    def flush(self, path: str, total: int, content_type: str = "") -> None:
        if self._file(path).stat().st_size != total:
            raise ValueError("size mismatch")

    def read(self, path: str) -> Iterator[bytes]:
        with open(self._file(path), "rb") as fh:
            while chunk := fh.read(256 * 1024):
                yield chunk

    def get(self, path: str) -> bytes | None:
        try:
            return self._file(path).read_bytes()
        except FileNotFoundError:
            return None

    def write(self, path: str, data: bytes, content_type: str = "") -> None:
        f = self._file(path)
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_bytes(data)

    def delete(self, path: str) -> None:
        f = self._file(path)
        for target in (f, f.with_name(f.name + ".meta.json")):
            try:
                os.remove(target)
            except FileNotFoundError:
                pass


class AdlsStorage:
    def __init__(self, settings: Settings):
        from azure.identity import DefaultAzureCredential
        from azure.storage.filedatalake import DataLakeServiceClient

        kwargs = {"managed_identity_client_id": settings.azure_client_id} if settings.azure_client_id else {}
        self.service = DataLakeServiceClient(account_url=settings.adls_account_url, credential=DefaultAzureCredential(**kwargs))
        self.legacy_fs = settings.adls_file_system
        self._known: set[str] = set()
        self._denied = False  # the identity may not create containers: user photos go to the shared file system

    def _split(self, path: str) -> tuple[str, str]:
        first, _, rest = path.partition("/")
        if first.startswith(USER_CONTAINER_PREFIX) and rest:
            return first, rest
        return self.legacy_fs, path  # written before per-user containers

    def _client(self, path: str):
        fs, rel = self._split(path)
        return self.service.get_file_system_client(fs).get_file_client(rel)

    def _ensure_container(self, fs: str) -> bool:
        """True when the container is there (made now if needed); False when the identity may not create containers."""
        if fs in self._known:
            return True
        if self._denied:
            return False
        from azure.core.exceptions import HttpResponseError, ResourceExistsError

        try:
            self.service.create_file_system(fs)
        except ResourceExistsError:
            pass
        except HttpResponseError as e:
            if e.status_code != 403:
                raise
            # Storage Blob Data Contributor only on ADLS_FILE_SYSTEM, not on the account (docs/MOBILE.md).
            log.warning("Cannot create photo container %s (%s); using %s/%s instead. Give the API's identity "
                        "Storage Blob Data Contributor on the storage account to get one container per user.",
                        fs, getattr(e, "error_code", None) or e.status_code, self.legacy_fs, SHARED_USERS_DIR)
            self._denied = True
            return False
        self._known.add(fs)
        return True

    def _placed(self, path: str) -> str:
        """Where a new file really goes: its user container, or users/<same path> in the shared file system."""
        fs, _ = self._split(path)
        if fs == self.legacy_fs or self._ensure_container(fs):
            return path
        return f"{SHARED_USERS_DIR}/{path}"

    def create(self, path: str, content_type: str = "", metadata: dict[str, str] | None = None) -> str:
        """Creates the empty file and returns the path it was stored under (keep that one: it may differ from path)."""
        from azure.storage.filedatalake import ContentSettings

        path = self._placed(path)
        self._client(path).create_file(
            content_settings=ContentSettings(content_type=content_type) if content_type else None, metadata=metadata or None)
        return path

    def append(self, path: str, offset: int, data: bytes) -> None:
        self._client(path).append_data(data, offset=offset, length=len(data))

    def flush(self, path: str, total: int, content_type: str = "") -> None:
        from azure.storage.filedatalake import ContentSettings

        # A flush without HTTP headers can clear them, so the content type is sent again; metadata is kept.
        self._client(path).flush_data(total, content_settings=ContentSettings(content_type=content_type) if content_type else None)

    def read(self, path: str) -> Iterator[bytes]:
        yield from self._client(path).download_file().chunks()

    def get(self, path: str) -> bytes | None:
        from azure.core.exceptions import ResourceNotFoundError

        try:
            return self._client(path).download_file().readall()
        except ResourceNotFoundError:
            return None

    def write(self, path: str, data: bytes, content_type: str = "") -> None:
        """A small file in one go (photo previews)."""
        from azure.storage.filedatalake import ContentSettings

        fs, _ = self._split(path)
        if fs != self.legacy_fs and not self._ensure_container(fs):
            raise PermissionError(f"cannot create container {fs}")
        self._client(path).upload_data(data, overwrite=True,
                                       content_settings=ContentSettings(content_type=content_type) if content_type else None)

    def delete(self, path: str) -> None:
        from azure.core.exceptions import ResourceNotFoundError

        try:
            self._client(path).delete_file()
        except ResourceNotFoundError:
            pass


def create_storage(settings: Settings) -> PhotoStorage | None:
    """None: photo storage is off (Azure without ADLS); the photo endpoints answer 503."""
    if settings.photo_storage == "off":
        return None
    if settings.photo_storage == "adls":
        if not settings.adls_account_url:
            raise RuntimeError("PHOTO_STORAGE=adls needs ADLS_ACCOUNT_URL (https://<account>.dfs.core.windows.net).")
        return AdlsStorage(settings)
    return LocalStorage(settings.local_photo_dir)
