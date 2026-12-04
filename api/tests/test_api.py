import hashlib
from urllib.parse import unquote

from conftest import ORIGIN, U1, sign_in

WEB = {"Origin": ORIGIN}
NATIVE = {"Origin": "capacitor://localhost"}
JPEG = b"\xff\xd8\xff\xe0" + b"x" * 5000


class _Signed:
    def __init__(self, data):
        self.status_code, self._data = 200, data

    def json(self):
        return self._data


def native_login(client, email="nowy@example.com"):
    return _Signed(sign_in(client, email))


def bearer(token):
    return {"Authorization": f"Bearer {token}", **NATIVE}


def test_sign_in_is_the_node_servers_and_a_podavo_session_is_accepted_here(client, node_calls):
    for path in ("/api/auth/login", "/api/auth/code", "/api/auth/google/native", "/api/auth/logout"):
        client.post(path, json={}, headers={**NATIVE, "X-Auth-Mode": "token"})
        assert node_calls[-1].url.path == path  # FastAPI has no sign-in of its own any more
    signed = sign_in(client, "ania@example.com")
    assert client.get("/api/favorites", headers=bearer(signed["token"])).status_code == 200
    assert client.get("/api/favorites", headers=bearer("x" * 43)).status_code == 401


def test_favorites_are_cleaned_and_private_to_the_user(client):
    token = native_login(client).json()["token"]
    assert client.get("/api/favorites").status_code == 401
    r = client.put("/api/favorites", json={"favorites": [{"type": "stop", "view": "ztm", "name": " Rejtana "}, {"type": "evil", "view": "x"}]},
                   headers=bearer(token))
    assert r.json() == {"favorites": [{"type": "stop", "view": "ztm", "name": "Rejtana"}]}
    assert client.get("/api/favorites", headers=bearer(token)).json()["favorites"][0]["name"] == "Rejtana"
    assert client.put("/api/preferences", json={"preferences": [1]}, headers=bearer(token)).status_code == 400
    assert client.put("/api/preferences", json={"preferences": {"exploreView": {"from": ["RZE"]}}}, headers=bearer(token)).json() == {"saved": True}


def test_cookie_sessions_need_the_app_origin_for_changes(client):
    client.cookies.set("rzbus_session", sign_in(client, "ania@example.com")["token"])
    assert client.put("/api/favorites", json={"favorites": []}, headers={"Origin": "https://evil.example"}).status_code == 403
    assert client.put("/api/favorites", json={"favorites": []}, headers=WEB).status_code == 200


def _trip(client, token, tid="trip0001"):
    fav = [{"type": "trip", "view": "podroz", "id": "f:1", "from": "Rzeszów", "to": "Rzym", "name": "Lot", "tid": tid, "status": "booked"}]
    client.put("/api/favorites", json={"favorites": fav}, headers=bearer(token))


def test_photo_upload_resumes_after_an_interruption_and_is_private(client):
    token = native_login(client).json()["token"]
    _trip(client, token)
    assert client.post("/api/photos", json={"tripId": "someone-else", "contentType": "image/jpeg", "size": 10}, headers=bearer(token)).status_code == 404
    assert client.post("/api/photos", json={"tripId": "trip0001", "contentType": "image/gif", "size": 10}, headers=bearer(token)).status_code == 415
    start = client.post("/api/photos", json={"tripId": "trip0001", "contentType": "image/jpeg", "size": len(JPEG), "caption": "Koloseum"},
                        headers=bearer(token))
    assert start.status_code == 201
    pid = start.json()["photo"]["id"]
    put = lambda offset, data: client.put(f"/api/photos/{pid}/content", content=data,
                                          headers={**bearer(token), "Upload-Offset": str(offset), "Content-Type": "application/octet-stream"})
    assert put(0, JPEG[:2000]).json()["photo"]["received"] == 2000
    # the connection dropped; the app asks how far it got and continues from there
    assert client.get(f"/api/photos/{pid}", headers=bearer(token)).json()["photo"]["received"] == 2000
    stale = put(0, JPEG[:2000])
    assert stale.status_code == 409 and stale.json()["received"] == 2000
    done = put(2000, JPEG[2000:]).json()["photo"]
    assert done["status"] == "ready" and done["received"] == len(JPEG)
    assert client.repo.photos_[pid]["sha256"] == hashlib.sha256(JPEG).hexdigest()
    file = client.get(f"/api/photos/{pid}/file", headers=bearer(token))
    assert file.content == JPEG and file.headers["content-type"] == "image/jpeg" and "private" in file.headers["cache-control"]
    other = sign_in(client, "ania@example.com")["token"]
    assert client.get(f"/api/photos/{pid}/file", headers=bearer(other)).status_code == 404
    assert [p["id"] for p in client.get("/api/photos?tripId=trip0001", headers=bearer(token)).json()["photos"]] == [pid]
    assert client.delete(f"/api/photos/{pid}", headers=bearer(token)).json() == {"deleted": True}


def test_photos_are_stored_in_the_users_container_by_trip_and_place(client):
    token = native_login(client).json()["token"]
    _trip(client, token)
    pid = client.post("/api/photos", json={"tripId": "trip0001", "contentType": "image/jpeg", "size": 10}, headers=bearer(token)).json()["photo"]["id"]
    container, trip_dir, place, name = client.repo.photos_[pid]["path"].split("/")
    assert container == "u-" + client.repo.photos_[pid]["userId"].lower()
    assert trip_dir == "trip0001" and place == "no-place" and name == f"{pid}.jpg"
    body = {"tripId": "trip0001", "contentType": "image/jpeg", "size": 10, "placeId": "p wawel/../x", "placeName": "Wawel – Kraków"}
    pid = client.post("/api/photos", json=body, headers=bearer(token)).json()["photo"]["id"]
    path = client.repo.photos_[pid]["path"]
    assert path.split("/")[1:3] == ["trip0001", "place-p_wawel____x"]
    # The storage alone ties the photo back to its place in the trip plan.
    meta = client.app.state.storage.metadata(path)
    assert meta["photo_id"] == pid and meta["trip_id"] == "trip0001"
    assert unquote(meta["place_id"]) == "p wawel/../x" and unquote(meta["place_name"]) == "Wawel – Kraków"
    assert all(v.isascii() for v in meta.values())


def test_adls_reads_old_paths_from_the_shared_file_system():
    from app.storage import AdlsStorage, user_container

    adls = AdlsStorage.__new__(AdlsStorage)
    adls.legacy_fs = "trip-photos"
    guid = "0b0e7f3a-9a1c-4d7e-9f00-1234567890ab"
    assert adls._split(f"u-{guid}/trip0001/no-place/x.jpg") == (f"u-{guid}", "trip0001/no-place/x.jpg")
    assert adls._split(f"{guid}/trip0001/x.jpg") == ("trip-photos", f"{guid}/trip0001/x.jpg")
    assert user_container(guid.upper()) == f"u-{guid}"


class _FakeFile:
    def __init__(self, files, key):
        self.files, self.key = files, key

    def create_file(self, **kw):
        self.files[self.key] = b""


class _FakeFs:
    def __init__(self, files, fs):
        self.files, self.fs = files, fs

    def get_file_client(self, rel):
        return _FakeFile(self.files, (self.fs, rel))


class _FakeService:
    """ADLS as the API sees it with Storage Blob Data Contributor only on trip-photos: new containers are refused."""

    def __init__(self, may_create):
        self.may_create, self.files, self.created = may_create, {}, []

    def create_file_system(self, fs):
        from azure.core.exceptions import HttpResponseError

        if not self.may_create:
            err = HttpResponseError(message="This request is not authorized to perform this operation using this permission.")
            err.status_code = 403
            raise err
        self.created.append(fs)

    def get_file_system_client(self, fs):
        return _FakeFs(self.files, fs)


def _adls(may_create):
    from app.storage import AdlsStorage

    adls = AdlsStorage.__new__(AdlsStorage)
    adls.legacy_fs, adls._known, adls._denied = "trip-photos", set(), False
    adls.service = _FakeService(may_create)
    return adls


def test_adls_without_rights_to_make_containers_keeps_photos_in_the_shared_file_system():
    guid = "0b0e7f3a-9a1c-4d7e-9f00-1234567890ab"
    adls = _adls(may_create=False)
    stored = adls.create(f"u-{guid}/trip0001/no-place/x.jpg", "image/jpeg")
    assert stored == f"users/u-{guid}/trip0001/no-place/x.jpg"
    assert ("trip-photos", f"users/u-{guid}/trip0001/no-place/x.jpg") in adls.service.files
    assert adls._split(stored) == ("trip-photos", stored)  # read, appended and deleted there later


def test_adls_with_rights_makes_one_container_per_user():
    guid = "0b0e7f3a-9a1c-4d7e-9f00-1234567890ab"
    adls = _adls(may_create=True)
    path = f"u-{guid}/trip0001/no-place/x.jpg"
    assert adls.create(path, "image/jpeg") == path
    assert adls.service.created == [f"u-{guid}"]
    assert (f"u-{guid}", "trip0001/no-place/x.jpg") in adls.service.files


def test_a_photo_keeps_the_sightseeing_place_it_was_taken_at(client):
    token = native_login(client).json()["token"]
    _trip(client, token)
    body = {"tripId": "trip0001", "contentType": "image/jpeg", "size": 10, "placeId": "p-wawel", "placeName": "Wawel"}
    photo = client.post("/api/photos", json=body, headers=bearer(token)).json()["photo"]
    assert photo["placeId"] == "p-wawel" and photo["placeName"] == "Wawel"
    plain = client.post("/api/photos", json={"tripId": "trip0001", "contentType": "image/jpeg", "size": 10}, headers=bearer(token)).json()["photo"]
    assert plain["placeId"] == "" and plain["placeName"] == ""


def test_a_file_that_is_not_the_declared_image_type_is_refused(client):
    token = native_login(client).json()["token"]
    _trip(client, token)
    pid = client.post("/api/photos", json={"tripId": "trip0001", "contentType": "image/jpeg", "size": 20}, headers=bearer(token)).json()["photo"]["id"]
    r = client.put(f"/api/photos/{pid}/content", content=b"<script>alert(1)</s>", headers={**bearer(token), "Upload-Offset": "0"})
    assert r.status_code == 415


def test_other_endpoints_go_to_node_with_the_bearer_token_as_its_session_cookie(client, node_calls):
    token = native_login(client).json()["token"]
    r = client.get("/api/flights?from=RZE", headers=bearer(token))
    assert r.json() == {"from": "node", "path": "/api/flights"} and r.headers["x-upstream"] == "node"
    sent = node_calls[-1]
    assert sent.url.query == b"from=RZE" and sent.headers["cookie"] == f"rzbus_session={token}" and "authorization" not in sent.headers
    client.post("/api/flights/fare", json={}, headers=bearer(token))
    assert node_calls[-1].headers["origin"] == ORIGIN  # Node's same-origin check accepts the app's change
    page = client.get("/plan")
    assert page.json()["path"] == "/plan"


def test_auth_config_adds_native_google_and_cors_allows_only_the_app_origins(client):
    cfg = client.get("/api/auth/config").json()
    assert cfg["emailEnabled"] is True and cfg["googleNativeEnabled"] is True and cfg["googleClientId"] == "web-client"
    ok = client.options("/api/favorites", headers={"Origin": "capacitor://localhost", "Access-Control-Request-Method": "PUT",
                                                    "Access-Control-Request-Headers": "authorization"})
    assert ok.headers.get("access-control-allow-origin") == "capacitor://localhost"
    bad = client.options("/api/favorites", headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "PUT"})
    assert "access-control-allow-origin" not in bad.headers


def test_node_sign_in_steps_give_apps_the_session_in_the_body_not_a_cookie(client):
    app = client.post("/api/auth/verify", json={"email": "a@b.pl", "code": "123456"}, headers={**NATIVE, "X-Auth-Mode": "token"})
    assert app.status_code == 201 and app.json() == {"user": {"id": "n1"}, "token": "A" * 43}
    assert "set-cookie" not in app.headers
    web = client.post("/api/auth/verify", json={}, headers=WEB)
    assert "rzbus_session=" in web.headers["set-cookie"] and "token" not in web.json()


def test_a_saved_trip_keeps_its_name_places_in_between_and_deep_steps_like_node():
    from app.favorites import normalize_favorites

    leg = {"kind": "flight", "snap": {"access": {"steps": [{"icon": "car", "text": "Jedź", "link": {"href": "https://maps.example/x", "label": "Mapy"}}]}}}
    [trip] = normalize_favorites([{"type": "trip", "view": "podroz", "id": "m:1", "from": "Rzeszów", "to": "Wrocław", "name": "Lot + pociąg",
                                   "title": "  Majówka nad morzem  ", "stops": ["Szczecin", "", "Gdańsk", 5], "trip": {"multi": True, "legs": [leg]}}])
    assert trip["title"] == "Majówka nad morzem"
    assert trip["stops"] == ["Szczecin", "Gdańsk"]
    assert trip["trip"]["legs"][0]["snap"]["access"]["steps"][0]["link"]["href"] == "https://maps.example/x"


def test_on_azure_photos_never_go_to_the_app_disk():
    from app.config import load_settings

    assert load_settings({"WEBSITE_SITE_NAME": "app-x"}).photo_storage == "off"
    assert load_settings({"WEBSITE_SITE_NAME": "app-x", "PHOTO_STORAGE": "local"}).photo_storage == "off"
    assert load_settings({"WEBSITE_SITE_NAME": "app-x", "ADLS_ACCOUNT_URL": "https://a.dfs.core.windows.net"}).photo_storage == "adls"
    assert load_settings({}).photo_storage == "local"  # development


def test_photo_storage_off_answers_503_so_the_app_keeps_the_photo_and_retries(client):
    token = native_login(client).json()["token"]
    _trip(client, token)
    client.app.state.storage = None
    r = client.post("/api/photos", json={"tripId": "trip0001", "contentType": "image/jpeg", "size": 10}, headers=bearer(token))
    assert r.status_code == 503


def test_a_storage_error_on_a_new_photo_is_a_retryable_503_not_a_500(client):
    token = native_login(client).json()["token"]
    _trip(client, token)

    class Broken:
        def create(self, *a, **kw):
            raise RuntimeError("AuthorizationPermissionMismatch")

    client.app.state.storage = Broken()
    r = client.post("/api/photos", json={"tripId": "trip0001", "contentType": "image/jpeg", "size": 10}, headers=bearer(token))
    assert r.status_code == 503 and r.json()["code"] == "photo-storage-error"


def test_cloud_space_is_5_gb_per_user_for_all_trips_and_the_library_lists_every_trip(client):
    token = native_login(client).json()["token"]
    _trip(client, token)
    limit = client.app.state.settings.photo_quota_bytes
    assert limit == 5 * 1024 ** 3
    start = lambda size: client.post("/api/photos", json={"tripId": "trip0001", "contentType": "image/jpeg", "size": size}, headers=bearer(token))
    pid = start(len(JPEG)).json()["photo"]["id"]
    client.put(f"/api/photos/{pid}/content", content=JPEG, headers={**bearer(token), "Upload-Offset": "0"})
    lib = client.get("/api/photos/library", headers=bearer(token)).json()
    assert [p["id"] for p in lib["photos"]] == [pid] and lib["photos"][0]["tripId"] == "trip0001"
    assert lib["usage"] == {"used": len(JPEG), "limit": limit, "count": 1}
    # A started upload reserves its full size, so the limit cannot be passed by uploading in parallel.
    for p in list(client.repo.photos_.values()):
        p["size"] = limit - 100
    r = start(200)
    assert r.status_code == 413 and r.json()["code"] == "photo-quota" and r.json()["limit"] == limit
    assert start(100).status_code == 201
    assert client.get("/api/photos/usage", headers=bearer(token)).json()["usage"]["used"] == limit


def _real_jpeg(w=3000, h=2000):
    """A real camera-sized JPEG, rotated by EXIF (orientation 6) and carrying a GPS tag."""
    from io import BytesIO

    from PIL import Image

    img = Image.new("RGB", (w, h), (40, 120, 200))
    exif = Image.Exif()
    exif[0x0112] = 6  # orientation: rotate 90° on display
    exif[0x8825] = {1: "N", 2: (50.0, 3.0, 0.0)}  # GPS
    out = BytesIO()
    img.save(out, "JPEG", quality=95, exif=exif)
    return out.getvalue()


def _upload(client, token, data):
    pid = client.post("/api/photos", json={"tripId": "trip0001", "contentType": "image/jpeg", "size": len(data)}, headers=bearer(token)).json()["photo"]["id"]
    for off in range(0, len(data), 4 * 1024 * 1024):
        client.put(f"/api/photos/{pid}/content", content=data[off:off + 4 * 1024 * 1024], headers={**bearer(token), "Upload-Offset": str(off)})
    return pid


def test_a_finished_upload_gets_a_small_upright_preview_without_metadata(client):
    from io import BytesIO

    from PIL import Image

    from app.thumbs import thumb_path

    token = native_login(client).json()["token"]
    _trip(client, token)
    photo = _real_jpeg()
    pid = _upload(client, token, photo)
    path = client.repo.photos_[pid]["path"]
    assert client.app.state.storage.get(thumb_path(path)) is not None  # made at upload, stored next to the photo
    assert thumb_path(path).endswith(f"/{pid}.thumb.jpg")
    r = client.get(f"/api/photos/{pid}/thumb", headers=bearer(token))
    assert r.status_code == 200 and r.headers["content-type"] == "image/jpeg" and "immutable" in r.headers["cache-control"]
    assert len(r.content) < 60 * 1024 < len(photo)
    with Image.open(BytesIO(r.content)) as t:
        assert t.size == (400, 600)  # shorter side 400, turned upright (the photo is 3000×2000 with orientation 6)
        assert not t.getexif()  # no GPS or camera data
    other = native_login(client, "inny@example.com").json()["token"]
    assert client.get(f"/api/photos/{pid}/thumb", headers=bearer(other)).status_code == 404
    client.delete(f"/api/photos/{pid}", headers=bearer(token))
    assert client.app.state.storage.get(thumb_path(path)) is None


def test_older_photos_get_their_preview_on_first_request_and_never_the_full_photo(client):
    from app.thumbs import thumb_path

    token = native_login(client).json()["token"]
    _trip(client, token)
    pid = _upload(client, token, _real_jpeg(1200, 900))
    path = client.repo.photos_[pid]["path"]
    client.app.state.storage.delete(thumb_path(path))  # as if uploaded before previews existed
    assert client.get(f"/api/photos/{pid}/thumb", headers=bearer(token)).status_code == 200
    assert client.app.state.storage.get(thumb_path(path)) is not None
    # A photo no preview can be made of: 404, never the photo itself.
    bad = _upload(client, token, JPEG)
    assert client.repo.photos_[bad]["status"] == "ready"
    r = client.get(f"/api/photos/{bad}/thumb", headers=bearer(token))
    assert r.status_code == 404 and r.json()["code"] == "thumb-unavailable"
