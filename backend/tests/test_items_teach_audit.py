"""Barcodes, variants, units, quick adjust, 'Teach a new item', learning source and the audit log."""
import io
import json
import os
import sys
import tempfile

if "app.main" not in sys.modules:  # running this file on its own
    _tmp = tempfile.mkdtemp()
    os.environ["DATABASE_URL"] = f"sqlite:///{_tmp}/test.db"
    os.environ["UPLOAD_DIR"] = f"{_tmp}/uploads"
    os.environ["PRELOAD_MODEL"] = "false"
    os.environ["SCHEDULER_ENABLED"] = "false"

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app.main import app


def signed_in(email, password) -> TestClient:
    c = TestClient(app)
    r = c.post("/api/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200, r.text
    c.headers["Authorization"] = f"Bearer {r.json()['access_token']}"
    return c


def jpg(size=(640, 480), color="orange") -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", size, color).save(buf, "JPEG")
    return buf.getvalue()


@pytest.fixture(scope="module")
def owner():
    with TestClient(app):
        yield signed_in("admin@example.com", "admin123")


@pytest.fixture(scope="module")
def shops(owner):
    """Two organizations with their administrators."""
    out = {}
    for name, email in (("Tool Shop", "tia@toolshop.com"), ("Paint Shop", "pia@paintshop.com")):
        r = owner.post("/api/organizations", json={"name": name, "admin_name": name, "admin_email": email,
                                                   "admin_password": "shop-password-1"})
        assert r.status_code == 201, r.text
        out[name] = signed_in(email, "shop-password-1")
    out["Tool Shop"].post("/api/categories", json={"name": "Hand tools"})
    out["Paint Shop"].post("/api/categories", json={"name": "Paint"})
    return out


def cat_id(c: TestClient, name: str) -> int:
    return next(x["id"] for x in c.get("/api/categories").json() if x["name"] == name)


def test_barcodes_units_and_lookup(shops):
    t, p = shops["Tool Shop"], shops["Paint Shop"]
    r = t.post("/api/inventory", json={"name": "Screws 4x40", "category_id": cat_id(t, "Hand tools"), "quantity": 3,
                                       "barcode": " 4006381333931 ", "sku": "SCR-440", "unit": "box", "pack_size": 200})
    assert r.status_code == 201, r.text
    item = r.json()
    assert item["barcode"] == "4006381333931" and item["unit"] == "box" and item["pack_size"] == 200
    # the same barcode twice in one organization is refused, but another organization may use it
    dup = t.post("/api/inventory", json={"name": "x", "category_id": cat_id(t, "Hand tools"), "barcode": "4006381333931"})
    assert dup.status_code == 409
    assert p.post("/api/inventory", json={"name": "Other", "category_id": cat_id(p, "Paint"),
                                          "barcode": "4006381333931"}).status_code == 201
    # scanning finds the item (also by SKU), only in your own organization
    assert t.get("/api/inventory/barcode/4006381333931").json()["id"] == item["id"]
    assert t.get("/api/inventory/barcode/SCR-440").json()["id"] == item["id"]
    assert p.get("/api/inventory/barcode/4006381333931").json()["name"] == "Other"
    assert t.get("/api/inventory/barcode/000").status_code == 404
    assert t.get("/api/inventory?q=4006381333931").json()["total"] == 1
    assert t.get("/api/inventory?q=scr-440").json()["total"] == 1
    assert t.post("/api/inventory", json={"name": "x", "category_id": cat_id(t, "Hand tools"),
                                          "unit": "bucket"}).status_code == 422


def test_quick_adjust(shops):
    t = shops["Tool Shop"]
    iid = t.get("/api/inventory/barcode/4006381333931").json()["id"]
    assert t.post(f"/api/inventory/{iid}/adjust", json={"delta": 2}).json()["quantity"] == 5
    assert t.post(f"/api/inventory/{iid}/adjust", json={"delta": -1, "reason": "Sold at counter"}).json()["quantity"] == 4
    assert t.post(f"/api/inventory/{iid}/adjust", json={"set_to": 10}).json()["quantity"] == 10
    assert t.post(f"/api/inventory/{iid}/adjust", json={"delta": -11}).status_code == 422
    assert t.post(f"/api/inventory/{iid}/adjust", json={}).status_code == 422
    hist = t.get(f"/api/history?item_id={iid}").json()
    assert hist[0]["reason"] == "Barcode scan" and any(h["reason"] == "Sold at counter" for h in hist)


def test_variants(shops):
    t = shops["Tool Shop"]
    cid = cat_id(t, "Hand tools")
    base = t.post("/api/inventory", json={"name": "Work gloves", "category_id": cid}).json()
    red = t.post("/api/inventory", json={"name": "Work gloves", "category_id": cid, "quantity": 4,
                                         "variant_of_id": base["id"], "variant_label": "Red / L", "unit": "pair"})
    assert red.status_code == 201, red.text
    red = red.json()
    assert red["display_name"] == "Work gloves – Red / L" and red["variant_of_name"] == "Work gloves"
    assert t.get(f"/api/inventory/{base['id']}").json()["variants"] == 1
    # one level only, a label is required, never itself
    assert t.post("/api/inventory", json={"name": "x", "category_id": cid, "variant_of_id": red["id"],
                                          "variant_label": "XL"}).status_code == 422
    assert t.post("/api/inventory", json={"name": "x", "category_id": cid,
                                          "variant_of_id": base["id"]}).status_code == 422
    assert t.put(f"/api/inventory/{base['id']}", json={"variant_of_id": base["id"],
                                                       "variant_label": "x"}).status_code == 422
    # another organization's item cannot be a base
    p = shops["Paint Shop"]
    assert p.post("/api/inventory", json={"name": "x", "category_id": cat_id(p, "Paint"), "variant_of_id": base["id"],
                                          "variant_label": "y"}).status_code == 422
    # deleting the base keeps the variant as an ordinary item
    assert t.delete(f"/api/inventory/{base['id']}").status_code == 204
    kept = t.get(f"/api/inventory/{red['id']}").json()
    assert kept["variant_of_id"] is None


def test_teach_new_item(shops):
    t = shops["Tool Shop"]
    cid = t.post("/api/categories", json={"name": "Torque Wrench"}).json()["id"]
    for i in range(3):
        r = t.post(f"/api/teach/{cid}", files={"file": (f"w{i}.jpg", jpg(), "image/jpeg")},
                   data={"bbox": json.dumps([0.1, 0.2, 0.7, 0.9])})
        assert r.status_code == 201, r.text
    sample = r.json()
    assert sample["bbox"] == [0.1, 0.2, 0.7, 0.9] and sample["width"] == 640
    # the category now has a model class to learn: its own name
    cat = next(c for c in t.get("/api/categories").json() if c["id"] == cid)
    assert cat["model_class"] == "torque wrench"
    ov = t.get("/api/teach").json()
    assert next(c for c in ov["categories"] if c["id"] == cid)["samples"] == 3
    assert len(t.get(f"/api/teach/{cid}").json()) == 3
    assert t.get("/api/training/stats").json()["taught"] == 3
    # tiny or malformed boxes are refused
    bad = t.post(f"/api/teach/{cid}", files={"file": ("x.jpg", jpg(), "image/jpeg")}, data={"bbox": "[0.1,0.1,0.11,0.11]"})
    assert bad.status_code == 422
    assert t.post(f"/api/teach/{cid}", files={"file": ("x.jpg", jpg(), "image/jpeg")},
                  data={"bbox": "nope"}).status_code == 422
    # other organizations cannot see or add to it
    p = shops["Paint Shop"]
    assert p.get(f"/api/teach/{cid}").status_code == 404
    assert p.delete(f"/api/teach/sample/{sample['id']}").status_code == 404
    assert t.delete(f"/api/teach/sample/{sample['id']}").status_code == 204
    assert t.get("/api/training/stats").json()["taught"] == 2


def test_learning_source_reads_the_app(shops, tmp_path):
    from training.app_source import import_app
    from training.build import build
    from training.config import load
    from training.sources import manifests

    cfg_file = tmp_path / "learn.yaml"
    cfg_file.write_text(f"name: t\ndata_dir: {tmp_path.as_posix()}\nclasses: {{}}\n"
                        "sources:\n  app: {enabled: true, mix_coco: false}\n", encoding="utf-8")
    cfg = load(cfg_file)
    samples = import_app(cfg, log=lambda *a: None)
    assert any(b[0] == "torque wrench" for s in samples for b in s["boxes"])
    assert "torque wrench" in cfg["classes"]
    # a fresh load (as in a later 'prepare' step) learns the classes from the saved list
    cfg2 = load(cfg_file)
    out = build(cfg2, manifests(cfg2), log=lambda *a: None)
    assert "torque wrench" in (out / "data.yaml").read_text(encoding="utf-8")


def test_audit_log(owner, shops):
    t, p = shops["Tool Shop"], shops["Paint Shop"]
    iid = t.get("/api/inventory/barcode/4006381333931").json()["id"]
    t.put(f"/api/inventory/{iid}", json={"sale_price": 12.5})
    log = t.get("/api/audit?action=item").json()
    assert log["total"] >= 3
    upd = next(e for e in log["items"] if e["action"] == "item.update")
    assert upd["changes"]["sale_price"] == [0, 12.5] and upd["user_name"] == "Tool Shop"
    assert any(e["action"] == "item.adjust" for e in log["items"])
    assert any(e["action"] == "teach.add" for e in t.get("/api/audit").json()["items"])
    assert any(e["action"] == "user.login" for e in t.get("/api/audit?action=user").json()["items"])
    # each organization sees only its own log
    assert all(e["organization_id"] == p.get("/api/auth/me").json()["organization_id"]
               for e in p.get("/api/audit").json()["items"])
    assert not any("Screws" in e["summary"] for e in p.get("/api/audit").json()["items"])
    # filters and export
    f = t.get("/api/audit/filters").json()
    assert "item.update" in f["actions"] and "Tool Shop" in f["users"]
    assert "sale_price" in t.get("/api/audit/export?format=csv").text
    # wrong password on a real account is recorded; passwords never are
    TestClient(app).post("/api/auth/login", json={"email": "tia@toolshop.com", "password": "wrong-password"})
    assert any(e["action"] == "user.login_failed" for e in t.get("/api/audit?action=user").json()["items"])
    t.post("/api/users", json={"email": "ugo@toolshop.com", "name": "Ugo", "password": "ugo-password-1"})
    assert "ugo-password-1" not in t.get("/api/audit/export?format=csv").text
    # only administrators; the owner sees every organization plus platform actions
    ugo = signed_in("ugo@toolshop.com", "ugo-password-1")
    assert ugo.get("/api/audit").status_code == 403
    every = owner.get("/api/platform/audit?page_size=200").json()["items"]
    assert {"Tool Shop", "Paint Shop"} <= {e["organization_name"] for e in every}
    plat = owner.get("/api/platform/audit?org_id=0").json()["items"]
    assert any(e["action"] == "organization.create" for e in plat) and all(e["organization_id"] is None for e in plat)
    assert owner.get("/api/platform/training").json()["organizations"]


def test_upc_and_ean_spellings_match(shops):
    from app.services.barcodes import spellings, upc_e_to_a

    assert upc_e_to_a("04252614") == "042100005264"  # GS1 example: UPC-E 0425261 -> UPC-A 04210000526 + check 4
    assert spellings("036000291452") == ["036000291452", "0036000291452"]
    assert spellings("0036000291452") == ["0036000291452", "036000291452"]
    t = shops["Tool Shop"]
    cid = cat_id(t, "Hand tools")
    item = t.post("/api/inventory", json={"name": "Glue", "category_id": cid, "barcode": "036000291452"}).json()
    # saved as UPC-A, scanned as EAN-13 (leading 0): same item
    assert t.get("/api/inventory/barcode/0036000291452").json()["id"] == item["id"]
    small = t.post("/api/inventory", json={"name": "Tiny tube", "category_id": cid, "barcode": "042100005264"}).json()
    assert t.get("/api/inventory/barcode/04252614").json()["id"] == small["id"]  # UPC-E on the package
