"""Stock per location and batch, receive / sell / write off / transfer, expiry, stock-takes, reports."""
import os
import sys
import tempfile
from datetime import date, timedelta

if "app.main" not in sys.modules:  # running this file on its own
    _tmp = tempfile.mkdtemp()
    os.environ["DATABASE_URL"] = f"sqlite:///{_tmp}/test.db"
    os.environ["UPLOAD_DIR"] = f"{_tmp}/uploads"
    os.environ["PRELOAD_MODEL"] = "false"
    os.environ["SCHEDULER_ENABLED"] = "false"

import pytest
from fastapi.testclient import TestClient

from app.main import app


def signed_in(email, password) -> TestClient:
    c = TestClient(app)
    r = c.post("/api/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200, r.text
    c.headers["Authorization"] = f"Bearer {r.json()['access_token']}"
    return c


@pytest.fixture(scope="module")
def shop():
    with TestClient(app):
        owner = signed_in("admin@example.com", "admin123")
        r = owner.post("/api/organizations", json={"name": "Grocer", "admin_name": "Gil", "admin_email": "gil@grocer.com",
                                                   "admin_password": "grocer-password-1"})
        assert r.status_code == 201, r.text
        g = signed_in("gil@grocer.com", "grocer-password-1")
        g.locs = {n: g.post("/api/locations", json={"name": n}).json()["id"] for n in ("Shop floor", "Back room")}
        cat = g.post("/api/categories", json={"name": "Dairy"}).json()["id"]
        g.item = g.post("/api/inventory", json={"name": "Yoghurt", "category_id": cat, "location_id": g.locs["Shop floor"],
                                                "quantity": 0, "cost_price": 0.5, "sale_price": 1.2}).json()["id"]
        yield g


def where(g, item_id):
    return {loc["location_name"]: loc for loc in g.get(f"/api/inventory/{item_id}/stock").json()["locations"]}


def test_receive_batches_with_expiry(shop):
    g, i, soon, later = shop, shop.item, date.today() + timedelta(days=5), date.today() + timedelta(days=40)
    r = g.post(f"/api/inventory/{i}/receive", json={"quantity": 10, "location_id": g.locs["Back room"], "unit_cost": 0.45,
                                                    "lot_code": "B1", "expiry_date": soon.isoformat(), "reference": "Dairy Co #77"})
    assert r.status_code == 200, r.text
    assert r.json()["quantity"] == 10 and r.json()["cost_price"] == 0.45  # delivery cost became the cost price
    g.post(f"/api/inventory/{i}/receive", json={"quantity": 6, "location_id": g.locs["Back room"], "lot_code": "B2",
                                                "expiry_date": later.isoformat()})
    back = where(g, i)["Back room"]
    assert back["quantity"] == 16 and [lot["lot_code"] for lot in back["lots"]] == ["B1", "B2"]  # earliest expiry first
    assert g.get(f"/api/history?item_id={i}").json()[0]["movement"] == "receive"
    assert any(x["reference"] == "Dairy Co #77" and x["lot_code"] == "B1" for x in g.get(f"/api/history?item_id={i}").json())


def test_transfer_keeps_batches_and_total(shop):
    g, i = shop, shop.item
    r = g.post(f"/api/inventory/{i}/transfer", json={"quantity": 12, "from_location_id": g.locs["Back room"],
                                                     "to_location_id": g.locs["Shop floor"]})
    assert r.status_code == 200, r.text
    assert r.json()["quantity"] == 16
    w = where(g, i)
    assert w["Shop floor"]["quantity"] == 12 and w["Back room"]["quantity"] == 4
    # FEFO: all of B1 (10) and 2 of B2 moved; B2 keeps its expiry at the new place
    assert {lot["lot_code"]: lot["quantity"] for lot in w["Shop floor"]["lots"]} == {"B1": 10, "B2": 2}
    assert g.post(f"/api/inventory/{i}/transfer", json={"quantity": 99, "from_location_id": g.locs["Back room"],
                                                        "to_location_id": g.locs["Shop floor"]}).status_code == 422
    assert g.post(f"/api/inventory/{i}/transfer", json={"quantity": 1, "from_location_id": g.locs["Back room"],
                                                        "to_location_id": g.locs["Back room"]}).status_code == 422


def test_sell_and_writeoff_are_different(shop):
    g, i = shop, shop.item
    assert g.post(f"/api/inventory/{i}/sell", json={"quantity": 3}).json()["quantity"] == 13
    r = g.post(f"/api/inventory/{i}/writeoff", json={"quantity": 2, "reason": "damaged", "location_id": g.locs["Shop floor"]})
    assert r.status_code == 200 and r.json()["quantity"] == 11
    assert g.post(f"/api/inventory/{i}/writeoff", json={"quantity": 1, "reason": "stolen"}).status_code == 422
    # a decrease in the item form can be marked as a write-off, too
    assert g.put(f"/api/inventory/{i}", json={"quantity": 10, "movement": "writeoff"}).status_code == 200
    moves = [h["movement"] for h in g.get(f"/api/history?item_id={i}").json()]
    assert moves.count("sale") == 1 and moves.count("writeoff") == 2
    # only the sale is revenue: 3 x 1.20
    rep = g.get("/api/reports/sales").json()
    w = {x["metric"]: x["id"] for x in rep["config"]["widgets"]}
    data = g.get("/api/reports/sales/data?days=7").json()["widgets"]
    assert data[w["revenue"]]["value"] == 3.6 and data[w["units_sold"]]["value"] == 3


def test_expiring_soon(shop):
    g = shop
    lots = g.get("/api/stock/expiring?days=10").json()["lots"]
    assert [(lot["lot_code"], lot["days_left"]) for lot in lots] == [("B1", 5)]
    assert lots[0]["value"] == round(lots[0]["quantity"] * 0.45, 2)
    # B2 was split by the transfer: one lot in each location
    assert sorted(lot["lot_code"] for lot in g.get("/api/stock/expiring?days=60").json()["lots"]) == ["B1", "B2", "B2"]
    # writing off expired stock takes the earliest-expiring units, wherever they are
    before = sum(lot["quantity"] for lot in lots)
    g.post(f"/api/inventory/{g.item}/writeoff", json={"quantity": 1, "reason": "expired", "any_location": True})
    assert sum(lot["quantity"] for lot in g.get("/api/stock/expiring?days=10").json()["lots"]) == before - 1


def test_stock_take(shop):
    g, i = shop, shop.item
    st = g.post("/api/stocktakes", json={"location_id": g.locs["Shop floor"], "note": "Friday count"})
    assert st.status_code == 201, st.text
    st = st.json()
    line = next(ln for ln in st["lines"] if ln["item_id"] == i)
    expected = line["expected"]
    assert expected == where(g, i)["Shop floor"]["quantity"]
    st = g.put(f"/api/stocktakes/{st['id']}/counts", json={"counts": {str(line["id"]): expected - 2}}).json()
    assert st["differences"] == 1 and st["value_difference"] == -2 * 0.45
    applied = g.post(f"/api/stocktakes/{st['id']}/apply").json()
    assert applied["status"] == "applied"
    assert where(g, i)["Shop floor"]["quantity"] == expected - 2
    h = g.get(f"/api/history?item_id={i}").json()[0]
    assert h["movement"] == "stocktake" and h["difference"] == -2
    assert g.post(f"/api/stocktakes/{st['id']}/apply").status_code == 409  # only once
    # shrinkage shows in the reports, and is not revenue
    from app.services.report_service import compute  # noqa: F401  (metric exists)
    assert any(t["status"] == "applied" for t in g.get("/api/stocktakes").json())


def test_stock_take_by_scanning(shop):
    g, i = shop, shop.item
    g.put(f"/api/inventory/{i}", json={"barcode": "4750001112223"})
    st = g.post("/api/stocktakes", json={"location_id": g.locs["Back room"]}).json()
    for _ in range(3):
        r = g.post(f"/api/stocktakes/{st['id']}/scan?code=4750001112223")
    assert r.status_code == 200 and r.json()["counted"] == 3
    assert g.post(f"/api/stocktakes/{st['id']}/scan?code=000").status_code == 404
    assert g.post(f"/api/stocktakes/{st['id']}/cancel").json()["status"] == "cancelled"


def test_operations_need_permission(shop):
    g = shop
    role = g.post("/api/roles", json={"name": "Till", "permissions": {"inventory": 2, "inventory.writeoff": 0,
                                                                       "inventory.stocktake": 0}}).json()
    g.post("/api/users", json={"email": "tim@grocer.com", "name": "Tim", "password": "tim-password-1", "role_id": role["id"]})
    t = signed_in("tim@grocer.com", "tim-password-1")
    assert t.post(f"/api/inventory/{g.item}/sell", json={"quantity": 1}).status_code == 200
    assert t.post(f"/api/inventory/{g.item}/writeoff", json={"quantity": 1}).status_code == 403
    assert t.post("/api/stocktakes", json={}).status_code == 403
    # other organizations see nothing
    owner = signed_in("admin@example.com", "admin123")
    assert owner.get(f"/api/inventory/{g.item}/stock").status_code == 404
    assert all(lot["item_name"] != "Yoghurt" for lot in owner.get("/api/stock/expiring?days=999").json()["lots"])


def test_losses_in_reports(shop):
    g = shop
    cfg = {"widgets": [{"id": m, "metric": m, "type": "kpi", "size": "sm"} for m in
                       ("writeoff_units", "writeoff_value", "shrinkage_value", "units_received", "expiring_count")]}
    d = g.post("/api/reports/movements/preview?days=7", json=cfg).json()["widgets"]
    assert d["writeoff_units"]["value"] == 4  # 2 damaged + 1 via item form + 1 expired
    assert d["units_received"]["value"] == 16
    assert d["shrinkage_value"]["value"] == round(2 * 0.45, 2)
    assert d["expiring_count"]["value"] == len(g.get("/api/stock/expiring").json()["lots"])  # same 30-day window
