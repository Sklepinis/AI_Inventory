"""Main scenario tests using a fake detector (no PyTorch)."""
import io
import os
import tempfile

_tmp = tempfile.mkdtemp()
os.environ["DATABASE_URL"] = f"sqlite:///{_tmp}/test.db"
os.environ["UPLOAD_DIR"] = f"{_tmp}/uploads"
os.environ["PRELOAD_MODEL"] = "false"
os.environ["SCHEDULER_ENABLED"] = "false"  # background jobs are tested by calling them directly

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app.deps import get_detector
from app.main import app
from app.services.object_detector import Detection, ModelLoadError, ObjectDetector


class FakeDetector(ObjectDetector):
    def __init__(self):
        super().__init__("fake.pt")
        self.model = object()

    def detect(self, img, floor_conf=0.1):
        return [Detection("bottle", 0.9, (0, 0, 100, 100)), Detection("bottle", 0.6, (200, 0, 300, 100)),
                Detection("cup", 0.8, (400, 0, 500, 100))]

    def set_weights(self, weights):
        pass


@pytest.fixture(scope="module")
def client():
    app.dependency_overrides[get_detector] = lambda: FakeDetector()
    with TestClient(app) as c:
        r = c.post("/api/auth/login", json={"email": "admin@example.com", "password": "admin123"})
        assert r.status_code == 200
        c.headers["Authorization"] = f"Bearer {r.json()['access_token']}"
        yield c


def login(client, email, password):
    r = client.post("/api/auth/login", json={"email": email, "password": password}, headers={"Authorization": ""})
    return r


def as_user(client, email, password):
    """A separate client using another user's token."""
    c = TestClient(app)
    r = login(client, email, password)
    assert r.status_code == 200, r.text
    c.headers["Authorization"] = f"Bearer {r.json()['access_token']}"
    return c


def png(size=(800, 600)):
    buf = io.BytesIO()
    Image.new("RGB", size, "white").save(buf, "PNG")
    return buf.getvalue()


def upload(client, path="/api/recognition/upload", **kw):
    r = client.post(path, files={"file": ("a.png", png(), "image/png")}, **kw)
    assert r.status_code == 202, r.text
    assert r.json()["status"] == "PROCESSING"  # recognition runs in the background
    return client.get(f"/api/recognition/{r.json()['id']}").json()


def qty(client):
    return {i["name"]: i["quantity"] for i in client.get("/api/inventory").json()["items"]}


def test_login_required(client):
    anon = TestClient(app)
    for path in ("/api/inventory", "/api/stats", "/api/categories", "/api/recognition", "/api/users",
                 "/api/auth/me", "/api/history", "/api/monitoring", "/api/settings"):
        assert anon.get(path).status_code == 401, path
    assert anon.post("/api/recognition/upload", files={"file": ("a.png", png(), "image/png")}).status_code == 401
    assert anon.get("/api/health").json()["status"] == "ok"
    bad = anon.get("/api/inventory", headers={"Authorization": "Bearer nonsense"})
    assert bad.status_code == 401


def test_invalid_file_rejected(client):
    for path in ("/api/recognition/upload", "/api/recognition/camera"):
        r = client.post(path, files={"file": ("a.txt", b"nope", "text/plain")})
        assert r.status_code == 400
    big = client.post("/api/recognition/upload",
                      files={"file": ("a.png", b"0" * (10 * 1024 * 1024 + 1), "image/png")})
    assert big.status_code == 400 and "10 MB" in big.json()["detail"]


def test_recognition_confirm_updates_inventory_and_history(client):
    before = len(client.get("/api/history").json())
    op = upload(client)
    assert op["status"] == "PENDING_REVIEW"
    assert op["counts"] == {"Bottles": 2, "Cups": 1}
    assert not any(d["low_confidence"] for d in op["detections"])
    # nothing changed before confirmation
    assert qty(client) == {}
    assert len(client.get("/api/history").json()) == before

    wrong = next(d for d in op["detections"] if d["class_name"] == "bottle")  # user removes a false detection
    r = client.post(f"/api/recognition/{op['id']}/confirm",
                    json={"corrections": [{"detection_id": wrong["id"], "removed": True}]})
    assert r.status_code == 200 and r.json()["operation"]["status"] == "CONFIRMED"
    assert qty(client) == {"Bottles": 1, "Cups": 1}

    hist = client.get("/api/history").json()
    assert len(hist) == before + 2
    h = hist[0]
    assert h["op_type"] == "recognition" and h["operation_id"] == op["id"]
    assert h["difference"] == h["new_quantity"] - h["old_quantity"] == 1
    assert client.get(f"/api/history/{h['id']}").json()["id"] == h["id"]
    assert client.get("/api/history/99999").status_code == 404
    assert client.post(f"/api/recognition/{op['id']}/confirm", json={}).status_code == 409


def test_reject_leaves_inventory_unchanged(client):
    before = qty(client)
    op = upload(client, "/api/recognition/camera")
    assert op["source"] == "camera"
    r = client.post(f"/api/recognition/{op['id']}/reject")
    assert r.status_code == 200 and r.json()["status"] == "REJECTED"
    assert qty(client) == before
    assert client.post(f"/api/recognition/{op['id']}/reject").status_code == 409


def test_manual_crud_low_stock_sort_export(client):
    cat = next(c for c in client.get("/api/categories").json() if c["name"] == "Books")
    r = client.post("/api/inventory", json={
        "name": "Dictionary", "description": "EN-DE", "category_id": cat["id"],
        "location_id": cat["default_location_id"], "quantity": 2, "min_quantity": 5})
    assert r.status_code == 201 and r.json()["low_stock"] is True
    iid = r.json()["id"]
    assert client.post("/api/inventory", json={"name": "x", "category_id": 9999}).status_code == 422
    assert client.put(f"/api/inventory/{iid}", json={"quantity": -1}).status_code == 422
    assert client.get("/api/inventory/9999").status_code == 404

    r = client.put(f"/api/inventory/{iid}", json={"quantity": 9, "reason": "Purchase"})
    assert r.json()["quantity"] == 9 and r.json()["low_stock"] is False
    assert client.put(f"/api/inventory/{iid}", json={"quantity": 1}).json()["low_stock"] is True

    assert [i["id"] for i in client.get("/api/inventory?low_stock=true").json()["items"]] == [iid]
    desc = client.get("/api/inventory?sort=quantity&order=desc").json()["items"]
    assert [i["quantity"] for i in desc] == sorted((i["quantity"] for i in desc), reverse=True)

    csv = client.get("/api/export/inventory?format=csv&low_stock=true")
    assert csv.status_code == 200 and "Dictionary" in csv.text and "Low stock" in csv.text
    assert client.get("/api/export/inventory?format=xlsx").content[:2] == b"PK"
    assert client.get("/api/export/history?format=csv").status_code == 200
    assert "CONFIRMED" in client.get("/api/export/recognition?format=csv").text


def test_delete_item_keeps_history(client):
    cat = next(c for c in client.get("/api/categories").json() if c["name"] == "Cups")
    iid = client.post("/api/inventory", json={"name": "Blue", "category_id": cat["id"],
                                              "quantity": 3}).json()["id"]
    assert client.delete(f"/api/inventory/{iid}").status_code == 204
    assert client.get(f"/api/inventory/{iid}").status_code == 404
    kept = [h for h in client.get("/api/history").json() if h["item_name"] == "Blue"]
    assert kept and kept[0]["item_id"] is None
    assert client.delete(f"/api/inventory/{iid}").status_code == 404


def test_category_and_location_crud_and_rules(client):
    loc = client.post("/api/locations", json={"name": "Temporary", "description": "x"}).json()
    assert client.post("/api/locations", json={"name": "Temporary"}).status_code == 409
    assert client.put(f"/api/locations/{loc['id']}", json={"name": "Temporary 2"}).json()["name"] == "Temporary 2"
    cat = client.post("/api/categories", json={
        "name": "Temporary", "model_class": "x", "default_location_id": loc["id"]}).json()
    assert client.post("/api/categories", json={
        "name": "Bad", "default_location_id": 9999}).status_code == 422
    assert client.delete(f"/api/locations/{loc['id']}").status_code == 204
    assert client.delete(f"/api/categories/{cat['id']}").status_code == 204
    used = next(c for c in client.get("/api/categories").json() if c["name"] == "Bottles")
    assert client.delete(f"/api/categories/{used['id']}").status_code == 409
    assert client.delete("/api/categories/9999").status_code == 404


def test_stats_dashboard(client):
    s = client.get("/api/stats").json()
    assert s["items_total"] >= 2 and s["units_total"] >= 2
    assert s["categories_total"] >= 3 and s["locations_total"] >= 2
    assert s["operations"]["CONFIRMED"] >= 1 and s["recent_operations"] and s["recent_changes"]
    assert s["by_category"] and s["by_location"] and s["by_category"][0]["units"] >= 1
    assert len(client.get("/api/stats?days=30").json()["changes_series"]) == 30
    assert len(s["changes_series"]) == 14 and sum(d["changes"] for d in s["changes_series"]) > 0


def test_confirm_modes_add_and_zero_missing(client):
    before = qty(client)
    client.post(f"/api/recognition/{upload(client)['id']}/confirm", json={"mode": "add"})
    after = qty(client)
    assert after["Bottles"] == before["Bottles"] + 2 and after["Cups"] == before["Cups"] + 1

    book = next(c for c in client.get("/api/categories").json() if c["name"] == "Books")
    client.post("/api/inventory", json={"name": "Books", "category_id": book["id"],
                                        "location_id": book["default_location_id"], "quantity": 7})
    r = client.post(f"/api/recognition/{upload(client)['id']}/confirm", json={"zero_missing": True})
    assert r.status_code == 200
    q = qty(client)
    assert q["Books"] == 0 and q["Bottles"] == 2 and q["Cups"] == 1


def test_unmapped_detections_are_added_to_inventory(client):
    class Laptops(FakeDetector):
        def detect(self, img, floor_conf=0.1):
            return [Detection("laptop", 0.9, (0, 0, 100, 100)), Detection("laptop", 0.8, (200, 0, 300, 100))]

    app.dependency_overrides[get_detector] = lambda: Laptops()
    try:
        op = upload(client, data={"known_only": "false"})  # unknown classes are normally ignored
        assert client.post(f"/api/recognition/{op['id']}/confirm", json={}).status_code == 200
    finally:
        app.dependency_overrides[get_detector] = lambda: FakeDetector()
    assert qty(client)["laptop"] == 2


def test_detector_failure_marks_operation_failed_and_retry(client):
    class Broken(FakeDetector):
        fail = True

        def detect(self, img, floor_conf=0.1):
            if Broken.fail:
                raise ModelLoadError("Failed to load the AI model")
            return super().detect(img)

    app.dependency_overrides[get_detector] = lambda: Broken()
    try:
        op = upload(client)
        assert op["status"] == "FAILED" and "model" in op["error"]
        assert client.post(f"/api/recognition/{op['id']}/confirm", json={}).status_code == 409
        Broken.fail = False
        assert client.post(f"/api/recognition/{op['id']}/retry").status_code == 200
        assert client.get(f"/api/recognition/{op['id']}").json()["status"] == "PENDING_REVIEW"
    finally:
        app.dependency_overrides[get_detector] = lambda: FakeDetector()


def test_monitoring_configuration(client):
    m = client.get("/api/monitoring").json()
    assert m["enabled"] is False
    assert client.put("/api/monitoring/configuration", json={"interval_minutes": 0}).status_code == 422
    assert client.put("/api/monitoring/configuration", json={"interval_minutes": 61}).status_code == 422
    r = client.put("/api/monitoring/configuration", json={"interval_minutes": 10})
    assert r.json()["interval_minutes"] == 10
    assert client.post("/api/monitoring/start").json()["enabled"] is True
    r = client.post("/api/recognition/camera", data={"monitor": "true"},
                    files={"file": ("a.png", png(), "image/png")})
    assert r.json()["source"] == "monitor"
    m = client.get("/api/monitoring").json()
    assert m["last_capture_at"] and len(m["recent_operations"]) == 1
    assert client.post("/api/monitoring/stop").json()["enabled"] is False


def test_detector_weights_fallback(tmp_path):
    real, fb = ObjectDetector.resolve(str(tmp_path / "missing" / "best.pt"))
    assert real == "yolo11n.pt" and fb is True
    assert ObjectDetector.resolve("yolo11n.pt") == ("yolo11n.pt", False)


def test_login_wrong_password_and_throttle(client):
    assert login(client, "admin@example.com", "wrong").status_code == 401
    assert login(client, "nobody@example.com", "x").status_code == 401
    codes = [login(client, "brute@example.com", "x").status_code for _ in range(10)]
    assert codes[:8] == [401] * 8 and codes[8:] == [429, 429]  # throttling after 8 failures
    assert login(client, "admin@example.com", "admin123").status_code == 200  # does not affect others


def test_roles_and_permissions(client):
    r = client.post("/api/users", json={"email": "Jonas@Example.com", "name": "Jonas",
                                        "password": "password-one1", "role": "user"})
    assert r.status_code == 201 and r.json()["email"] == "jonas@example.com"
    assert client.post("/api/users", json={"email": "jonas@example.com", "name": "X",
                                           "password": "password-one1"}).status_code == 409
    assert client.post("/api/users", json={"email": "a@b.lt", "name": "X", "password": "short"}).status_code == 422
    u = as_user(client, "jonas@example.com", "password-one1")

    # a user can use the inventory and recognition
    assert u.get("/api/inventory").status_code == 200
    cat = next(c for c in u.get("/api/categories").json() if c["name"] == "Books")
    r = u.post("/api/inventory", json={"name": "Jonas's book", "category_id": cat["id"], "quantity": 4})
    assert r.status_code == 201
    iid = r.json()["id"]
    assert u.put(f"/api/inventory/{iid}", json={"quantity": 6, "reason": "Purchase"}).status_code == 200
    # ... but not administration
    assert u.delete(f"/api/inventory/{iid}").status_code == 403
    assert u.post("/api/categories", json={"name": "New"}).status_code == 403
    assert u.post("/api/locations", json={"name": "New"}).status_code == 403
    assert u.put("/api/settings", json={"confidence_threshold": 0.5, "max_image_px": 1280,
                                         "model_weights": "yolo11n.pt"}).status_code == 403
    assert u.get("/api/users").status_code == 403
    assert u.post("/api/users", json={"email": "c@d.lt", "name": "C", "password": "password-one1"}).status_code == 403
    # an administrator can
    assert client.delete(f"/api/inventory/{iid}").status_code == 204


def test_actions_are_attributed_to_users(client):
    u = as_user(client, "jonas@example.com", "password-one1")
    cat = next(c for c in u.get("/api/categories").json() if c["name"] == "Cups")
    iid = u.post("/api/inventory", json={"name": "Jonas's cup", "category_id": cat["id"], "quantity": 2}).json()["id"]
    u.put(f"/api/inventory/{iid}", json={"quantity": 5})
    rows = [h for h in client.get("/api/history").json() if h["item_name"] == "Jonas's cup"]
    assert rows and all(h["user_name"] == "Jonas" for h in rows)
    op = upload(u)
    assert op["user_name"] == "Jonas"
    u.post(f"/api/recognition/{op['id']}/reject")
    assert "Jonas" in client.get(f"/api/history/{rows[0]['id']}").text
    assert "User" in client.get("/api/export/history?format=csv").text


def test_profile_edit_password_and_avatar(client):
    u = as_user(client, "jonas@example.com", "password-one1")
    me = u.get("/api/auth/me").json()
    assert me["role"] == "user" and me["avatar_url"] is None
    assert u.put("/api/auth/me", json={"name": "Jonas P.", "email": "jonas.p@example.com"}).json()["name"] == "Jonas P."
    assert u.put("/api/auth/me", json={"name": "X", "email": "admin@example.com"}).status_code == 409
    assert u.put("/api/auth/me", json={"name": "X", "email": "not-an-email"}).status_code == 422

    r = u.post("/api/auth/me/avatar", files={"file": ("a.png", png((600, 300)), "image/png")})
    assert r.status_code == 200 and r.json()["avatar_url"].startswith("/media/")
    img = u.get(r.json()["avatar_url"])
    assert img.status_code == 200
    from io import BytesIO
    assert Image.open(BytesIO(img.content)).size == (256, 256)  # square
    assert u.post("/api/auth/me/avatar", files={"file": ("a.txt", b"x", "text/plain")}).status_code == 400
    assert u.delete("/api/auth/me/avatar").json()["avatar_url"] is None

    assert u.post("/api/auth/me/password", json={"current_password": "bloga", "new_password": "new-password-1"}).status_code == 400
    assert u.post("/api/auth/me/password", json={"current_password": "password-one1", "new_password": "short"}).status_code == 422
    r = u.post("/api/auth/me/password", json={"current_password": "password-one1", "new_password": "new-password-1"})
    assert r.status_code == 200 and r.json()["access_token"]
    # the old sign-in stops working (other devices are signed out); the new token works
    assert u.get("/api/auth/me").status_code == 401
    u.headers["Authorization"] = f"Bearer {r.json()['access_token']}"
    assert u.get("/api/auth/me").status_code == 200
    assert login(client, "jonas.p@example.com", "password-one1").status_code == 401
    assert login(client, "jonas.p@example.com", "new-password-1").status_code == 200


def test_admin_user_management_guards(client):
    # an organization administrator (the seeded account is the platform owner)
    assert client.post("/api/users", json={"email": "boss@example.com", "name": "Boss",
                                           "password": "boss-password-1", "role": "admin"}).status_code == 201
    boss = as_user(client, "boss@example.com", "boss-password-1")
    users = boss.get("/api/users").json()
    admin = next(x for x in users if x["email"] == "boss@example.com")
    jonas = next(x for x in users if x["email"] == "jonas.p@example.com")
    client = boss
    # an administrator cannot demote or disable themselves
    assert client.put(f"/api/users/{admin['id']}", json={"role": "user"}).status_code == 409
    assert client.put(f"/api/users/{admin['id']}", json={"is_active": False}).status_code == 409
    assert client.put("/api/users/9999", json={"name": "X"}).status_code == 404
    # role change, password reset
    r = client.put(f"/api/users/{jonas['id']}", json={"role": "admin", "password": "reset-password-123"})
    assert r.json()["role"] == "admin"
    assert login(client, "jonas.p@example.com", "reset-password-123").status_code == 200
    # a disabled user can neither sign in nor use an old token
    tok = as_user(client, "jonas.p@example.com", "reset-password-123")
    assert client.put(f"/api/users/{jonas['id']}", json={"role": "user", "is_active": False}).json()["is_active"] is False
    assert login(client, "jonas.p@example.com", "reset-password-123").status_code == 403
    assert tok.get("/api/inventory").status_code == 401
    # duplicate email
    assert client.put(f"/api/users/{jonas['id']}", json={"email": "admin@example.com"}).status_code == 409


class Cluttered(FakeDetector):
    """A scene with one real item, a big background person, and a tiny speck."""

    def detect(self, img, floor_conf=0.1):
        return [Detection("person", 0.95, (0, 0, 600, 600)),         # background, not a category
                Detection("bottle", 0.90, (300, 200, 500, 450)),     # the item, near the centre
                Detection("bottle", 0.80, (10, 10, 30, 30))]         # tiny, <1 % of the image


def _with(detector):
    app.dependency_overrides[get_detector] = lambda: detector


def test_known_only_ignores_background_and_tiny_objects(client):
    _with(Cluttered())
    try:
        op = upload(client)
        assert op["status"] == "PENDING_REVIEW" and op["known_only"] is True
        assert [d["class_name"] for d in op["detections"]] == ["bottle"]  # person + speck ignored
        assert op["ignored"] == 2 and op["counts"] == {"Bottles": 1}

        # "show all objects": re-run on the stored image without the filter
        r = client.post(f"/api/recognition/{op['id']}/retry", json={"known_only": False})
        assert r.status_code == 200
        again = client.get(f"/api/recognition/{op['id']}").json()
        assert again["known_only"] is False and again["ignored"] == 1  # only the speck is still too small
        assert sorted(d["class_name"] for d in again["detections"]) == ["bottle", "person"]
        client.post(f"/api/recognition/{op['id']}/reject")
    finally:
        _with(FakeDetector())


def test_single_item_mode_keeps_only_the_main_object(client):
    class Two(FakeDetector):
        def detect(self, img, floor_conf=0.1):
            return [Detection("bottle", 0.7, (10, 10, 120, 120)),       # small, in a corner
                    Detection("bottle", 0.9, (250, 150, 550, 450)),     # big, centred -> the main item
                    Detection("cup", 0.8, (600, 400, 700, 500))]

    _with(Two())
    try:
        op = upload(client, data={"focus": "single"})
        assert op["focus"] == "single" and len(op["detections"]) == 3
        live = [d for d in op["detections"] if not d["removed"]]
        assert len(live) == 1 and live[0]["bbox"] == [250, 150, 550, 450]
        assert op["counts"] == {"Bottles": 1}  # the others stay listed (restorable) but are not counted
        r = client.post(f"/api/recognition/{op['id']}/confirm", json={})
        assert r.status_code == 200 and r.json()["operation"]["counts"] == {"Bottles": 1}
    finally:
        _with(FakeDetector())
    assert client.post("/api/recognition/upload", data={"focus": "bogus"},
                       files={"file": ("a.png", png(), "image/png")}).status_code == 422


def test_nothing_known_is_rejected_with_a_helpful_message_and_retry_works(client):
    class OnlyPeople(FakeDetector):
        def detect(self, img, floor_conf=0.1):
            return [Detection("person", 0.9, (0, 0, 300, 400)), Detection("chair", 0.8, (300, 0, 600, 400))]

    _with(OnlyPeople())
    try:
        op = upload(client)
        assert op["status"] == "REJECTED" and "2 other objects ignored" in op["error"]
        client.post(f"/api/recognition/{op['id']}/retry", json={"known_only": False})
        assert client.get(f"/api/recognition/{op['id']}").json()["status"] == "PENDING_REVIEW"
        client.post(f"/api/recognition/{op['id']}/confirm", json={})
        assert client.post(f"/api/recognition/{op['id']}/retry").status_code == 409  # confirmed: cannot be re-run
    finally:
        _with(FakeDetector())


def test_filter_settings_default_and_update(client):
    s = client.get("/api/settings").json()
    assert s["known_only"] is True and s["min_area_pct"] == 1.0
    body = {k: s[k] for k in ("confidence_threshold", "max_image_px", "model_weights")}
    assert client.put("/api/settings", json={**body, "known_only": False, "min_area_pct": 50}).status_code == 200
    try:
        _with(Cluttered())
        op = upload(client)  # known_only now defaults to False; the 50 % minimum keeps only the huge person box
        assert op["known_only"] is False
        assert [d["class_name"] for d in op["detections"]] == ["person"] and op["ignored"] == 2
    finally:
        _with(FakeDetector())
        client.put("/api/settings", json={**body, "known_only": True, "min_area_pct": 1.0})
    assert client.put("/api/settings", json={**body, "known_only": True, "min_area_pct": 99}).status_code == 422


def test_training_stats_and_dataset_export(client):
    import io
    import zipfile

    st = client.get("/api/training/stats").json()
    assert st["images"] > 0 and st["boxes"] >= st["images"]
    names = {c["name"] for c in st["classes"]}
    assert {"bottle", "cup"} <= names and all(c["target"] == 100 for c in st["classes"])
    assert st["ready"] is False  # nowhere near 100 boxes per class in a test run

    r = client.get("/api/training/export")
    assert r.status_code == 200 and r.headers["content-type"] == "application/zip"
    z = zipfile.ZipFile(io.BytesIO(r.content))
    files = z.namelist()
    assert "data.yaml" in files
    yaml_text = z.read("data.yaml").decode()
    assert "path:" not in yaml_text and "bottle" in yaml_text and "images/val" in yaml_text
    labels = [f for f in files if f.startswith("labels/") and f.endswith(".txt")]
    images = [f for f in files if f.startswith("images/") and f.endswith(".jpg")]
    assert labels and len(labels) == len(images)
    for f in labels:
        for line in z.read(f).decode().strip().splitlines():
            cls, *box = line.split()
            assert int(cls) >= 0 and len(box) == 4 and all(0 <= float(v) <= 1 for v in box)
    assert any(f.startswith("images/train/") for f in files) and any(f.startswith("images/val/") for f in files)


def test_training_endpoints_are_admin_only(client):
    anon = TestClient(app)
    assert anon.get("/api/training/stats").status_code == 401
    client.post("/api/users", json={"email": "trainer@example.com", "name": "T", "password": "password-one1"})
    u = as_user(client, "trainer@example.com", "password-one1")
    assert u.get("/api/training/stats").status_code == 403
    assert u.get("/api/training/export").status_code == 403


def test_unknown_objects_are_not_labelled_and_must_be_resolved(client):
    class Unsure(FakeDetector):
        def detect(self, img, floor_conf=0.1):
            return [Detection("cup", 0.9, (0, 0, 200, 200)), Detection("bottle", 0.3, (300, 0, 500, 200))]

    _with(Unsure())
    try:
        op = upload(client)
        unknown = next(d for d in op["detections"] if d["low_confidence"])
        assert unknown["category_id"] is None  # no invented label, even though "bottle" is a known class
        assert op["counts"] == {"Cups": 1, "Unknown": 1}
        r = client.post(f"/api/recognition/{op['id']}/confirm", json={})
        assert r.status_code == 409 and "unknown object" in r.json()["detail"]
        cups = next(c for c in client.get("/api/categories").json() if c["name"] == "Cups")
        r = client.post(f"/api/recognition/{op['id']}/confirm", json={"mode": "add", "corrections": [
            {"detection_id": unknown["id"], "category_id": cups["id"]}]})
        assert r.status_code == 200 and r.json()["operation"]["counts"] == {"Cups": 2}

        op = upload(client)  # removing the unknown object is the other way to resolve it
        unknown = next(d for d in op["detections"] if d["low_confidence"])
        assert client.post(f"/api/recognition/{op['id']}/confirm", json={"corrections": [
            {"detection_id": unknown["id"], "removed": True}]}).status_code == 200
    finally:
        _with(FakeDetector())


def test_rename_detection_creates_or_reuses_a_category(client):
    class Mugs(FakeDetector):
        def detect(self, img, floor_conf=0.1):
            return [Detection("Coffee cup", 0.9, (0, 0, 200, 200)), Detection("thing", 0.2, (300, 0, 500, 200))]

    _with(Mugs())
    try:
        op = upload(client, data={"known_only": "false"})
        mug, thing = op["detections"]
        r = client.post(f"/api/recognition/{op['id']}/confirm", json={"corrections": [
            {"detection_id": mug["id"], "new_category_name": "Coffee mugs"},
            {"detection_id": thing["id"], "new_category_name": "Spare parts"}]})
        assert r.status_code == 200
        cats = {c["name"]: c for c in client.get("/api/categories").json()}
        assert cats["Coffee mugs"]["model_class"] == "Coffee cup"  # renaming links the class for next time
        assert cats["Spare parts"]["model_class"] is None          # an unknown object's guess is not trusted
        assert qty(client)["Coffee mugs"] == 1 and qty(client)["Spare parts"] == 1

        op = upload(client)  # next time "Coffee cup" maps straight to the renamed category
        assert op["counts"] == {"Coffee mugs": 1} and op["ignored"] == 1  # "thing" is not a category
        client.post(f"/api/recognition/{op['id']}/reject")
    finally:
        _with(FakeDetector())


def test_category_matches_several_class_names_case_insensitively(client):
    class OpenImagesStyle(FakeDetector):
        def detect(self, img, floor_conf=0.1):
            return [Detection("Mug", 0.9, (0, 0, 200, 200)), Detection("Bottle", 0.9, (300, 0, 500, 200)),
                    Detection("Mobile phone", 0.9, (550, 0, 750, 200))]

    cups = next(c for c in client.get("/api/categories").json() if c["name"] == "Cups")
    client.put(f"/api/categories/{cups['id']}", json={**{k: cups[k] for k in ("name", "description", "default_location_id")},
                                                      "model_class": "cup, mug, coffee cup"})
    _with(OpenImagesStyle())
    try:
        op = upload(client)  # "Bottle" matches "bottle"; "Mug" matches the Cups list; phones are not a category
        assert op["counts"] == {"Bottles": 1, "Cups": 1} and op["ignored"] == 1
        client.post(f"/api/recognition/{op['id']}/reject")
    finally:
        _with(FakeDetector())
