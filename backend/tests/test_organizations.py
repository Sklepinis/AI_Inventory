"""Organizations, per-tab/view permissions, prices/sales and the six reports."""
import io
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

from app.deps import get_detector
from app.main import app
from app.permissions import resolve
from app.services.object_detector import Detection, ObjectDetector


class Fake(ObjectDetector):
    def __init__(self):
        super().__init__("fake.pt")
        self.model = object()

    def detect(self, img, floor_conf=0.1):
        return [Detection("bottle", 0.9, (0, 0, 100, 100))]

    def set_weights(self, weights):
        pass


def signed_in(email, password) -> TestClient:
    c = TestClient(app)
    r = c.post("/api/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200, r.text
    c.headers["Authorization"] = f"Bearer {r.json()['access_token']}"
    return c


@pytest.fixture(scope="module")
def owner():
    app.dependency_overrides[get_detector] = lambda: Fake()
    with TestClient(app):
        yield signed_in("admin@example.com", "admin123")


@pytest.fixture(scope="module")
def org_b(owner):
    r = owner.post("/api/organizations", json={"name": "Shop B", "admin_name": "Bea",
                                               "admin_email": "bea@shopb.com",
                                               "admin_password": "bea-password-1"})
    assert r.status_code == 201, r.text
    assert r.json()["admins"] == ["bea@shopb.com"]
    return r.json()


def test_owner_is_above_organizations(owner, org_b):
    me = owner.get("/api/auth/me").json()
    assert me["role"] == "owner" and me["permissions"]["reports"] == 2
    names = [o["name"] for o in owner.get("/api/organizations").json()]
    assert "Shop B" in names
    assert owner.post("/api/organizations", json={"name": "Shop B", "admin_name": "X",
                                                  "admin_email": "x@shopb.com",
                                                  "admin_password": "x-password-1"}).status_code == 409
    bea = signed_in("bea@shopb.com", "bea-password-1")
    assert bea.get("/api/organizations").status_code == 403  # an org admin is not the owner
    assert bea.get("/api/auth/me").json()["organization_name"] == "Shop B"
    # a new organization starts with the default access roles
    assert {r["name"] for r in bea.get("/api/roles").json()} >= {"Manager", "Staff", "Viewer"}


def test_organizations_cannot_see_each_other(owner, org_b):
    # organization A (the owner's) has data
    cat = owner.post("/api/categories", json={"name": "Secret A", "model_class": "bottle"}).json()
    item = owner.post("/api/inventory", json={"name": "A-only item", "category_id": cat["id"],
                                             "quantity": 7}).json()
    loc = owner.get("/api/locations").json()[0]
    bea = signed_in("bea@shopb.com", "bea-password-1")
    # ... organization B sees none of it
    assert bea.get("/api/inventory").json()["total"] == 0
    assert bea.get("/api/categories").json() == []
    assert bea.get("/api/locations").json() == []
    assert bea.get("/api/history").json() == []
    assert bea.get("/api/recognition").json() == []
    assert bea.get(f"/api/inventory/{item['id']}").status_code == 404
    assert bea.put(f"/api/inventory/{item['id']}", json={"quantity": 0}).status_code == 404
    assert bea.put(f"/api/categories/{cat['id']}", json={"name": "Hacked"}).status_code == 404
    assert bea.delete(f"/api/locations/{loc['id']}").status_code == 404
    stats = bea.get("/api/stats").json()
    assert stats["items_total"] == 0 and stats["units_total"] == 0 and stats["recent_changes"] == []
    assert all(u["organization_name"] == "Shop B" for u in bea.get("/api/users").json())
    # the same names can exist in both organizations
    assert bea.post("/api/categories", json={"name": "Secret A"}).status_code == 201
    # and B cannot attach its item to A's category
    assert bea.post("/api/inventory", json={"name": "x", "category_id": cat["id"]}).status_code == 422


def test_recognition_uses_own_categories(owner, org_b):
    bea = signed_in("bea@shopb.com", "bea-password-1")
    buf = io.BytesIO()
    Image.new("RGB", (640, 480), "white").save(buf, "PNG")
    r = bea.post("/api/recognition/upload", files={"file": ("a.png", buf.getvalue(), "image/png")},
                 data={"known_only": "false"})
    assert r.status_code == 202
    op = bea.get(f"/api/recognition/{r.json()['id']}").json()
    # A's "bottle" category must not be matched in B
    assert all(d["category_id"] is None for d in op["detections"])
    assert owner.get(f"/api/recognition/{op['id']}").status_code == 404


def test_disabled_organization_and_switching(owner, org_b):
    bea = signed_in("bea@shopb.com", "bea-password-1")
    assert owner.put(f"/api/organizations/{org_b['id']}", json={"is_active": False}).json()["is_active"] is False
    assert bea.get("/api/inventory").status_code == 403
    r = TestClient(app).post("/api/auth/login", json={"email": "bea@shopb.com", "password": "bea-password-1"})
    assert r.status_code == 403
    owner.put(f"/api/organizations/{org_b['id']}", json={"is_active": True})
    # the owner monitors organization B from the platform console (no need to work inside it)
    d = owner.get(f"/api/platform/organizations/{org_b['id']}?days=30").json()
    assert d["name"] == "Shop B" and d["counts"]["categories"] == 1
    assert [u["email"] for u in d["user_list"]] == ["bea@shopb.com"]
    assert bea.get(f"/api/platform/organizations/{org_b['id']}").status_code == 403


def test_permission_resolution():
    p = resolve({"inventory": 2, "inventory.prices": 1, "reports": 1, "reports.sales": 0})
    assert p["inventory"] == 2 and p["inventory.prices"] == 1 and p["inventory.export"] == 1
    assert p["reports.inventory"] == 1 and p["reports.sales"] == 0
    assert p["settings"] == 0 and p["settings.training"] == 0  # a view never exceeds its tab
    # overrides win over the role, but are still capped by the tab
    p = resolve({"inventory": 1}, {"inventory.prices": 2, "settings.training": 1, "bogus": 2})
    assert p["inventory.prices"] == 1 and p["settings.training"] == 0 and "bogus" not in p


def test_roles_and_overrides(owner, org_b):
    bea = signed_in("bea@shopb.com", "bea-password-1")
    cat = bea.post("/api/categories", json={"name": "Tools"}).json()
    item = bea.post("/api/inventory", json={"name": "Drill", "category_id": cat["id"], "quantity": 5,
                                            "cost_price": 40, "sale_price": 65}).json()
    assert item["sale_price"] == 65
    role = bea.post("/api/roles", json={"name": "Counter", "permissions": {
        "inventory": 2, "inventory.prices": 0, "reports": 1, "reports.sales": 0, "dashboard": 1,
        "dashboard.charts": 0}}).json()
    assert bea.post("/api/roles", json={"name": "Counter"}).status_code == 409
    assert bea.post("/api/users", json={"email": "cal@shopb.com", "name": "Cal", "password": "cal-password-1",
                                        "role_id": role["id"]}).status_code == 201
    cal = signed_in("cal@shopb.com", "cal-password-1")
    perms = cal.get("/api/auth/me").json()["permissions"]
    assert perms["inventory"] == 2 and perms["inventory.prices"] == 0 and perms["categories"] == 0
    # prices are hidden and cannot be changed
    got = cal.get(f"/api/inventory/{item['id']}").json()
    assert got["cost_price"] is None and got["sale_price"] is None
    assert cal.put(f"/api/inventory/{item['id']}", json={"sale_price": 1}).status_code == 403
    assert cal.put(f"/api/inventory/{item['id']}", json={"quantity": 4}).status_code == 200
    # hidden tabs and views
    assert cal.get("/api/settings").status_code == 403
    assert cal.post("/api/categories", json={"name": "Nope"}).status_code == 403
    assert cal.get("/api/reports/sales").status_code == 403
    assert cal.get("/api/reports/inventory").status_code == 200
    assert [r["key"] for r in cal.get("/api/reports").json()] == [
        "inventory", "movements", "low_stock", "recognition", "team"]
    assert cal.get("/api/stats").json()["changes_series"] is None  # dashboard charts hidden
    assert cal.get("/api/users").status_code == 403 and cal.get("/api/roles").status_code == 403
    # a personal override: Cal may see prices, nothing else changes
    cal_id = next(u["id"] for u in bea.get("/api/users").json() if u["email"] == "cal@shopb.com")
    r = bea.put(f"/api/users/{cal_id}", json={"permission_overrides": {"inventory.prices": 1}})
    assert r.json()["permission_overrides"] == {"inventory.prices": 1}
    assert cal.get(f"/api/inventory/{item['id']}").json()["sale_price"] == 65
    assert cal.put(f"/api/inventory/{item['id']}", json={"sale_price": 1}).status_code == 403
    # a role in use cannot be deleted; another organization's role cannot be assigned
    assert bea.delete(f"/api/roles/{role['id']}").status_code == 409
    a_role = owner.get("/api/roles").json()[0]
    assert bea.put(f"/api/users/{cal_id}", json={"role_id": a_role["id"]}).status_code == 422


def test_sales_and_reports(owner, org_b):
    bea = signed_in("bea@shopb.com", "bea-password-1")
    cat = next(c for c in bea.get("/api/categories").json() if c["name"] == "Tools")
    item = bea.post("/api/inventory", json={"name": "Saw", "category_id": cat["id"], "quantity": 10,
                                            "min_quantity": 4, "cost_price": 6, "sale_price": 10}).json()
    bea.put(f"/api/inventory/{item['id']}", json={"quantity": 7, "reason": "Sold 3"})  # 3 x 10 = 30
    bea.put(f"/api/inventory/{item['id']}", json={"quantity": 2, "sale_price": 12})   # 5 x 12 = 60
    reports = bea.get("/api/reports").json()
    assert [r["key"] for r in reports] == ["inventory", "sales", "movements", "low_stock", "recognition", "team"]
    sales = bea.get("/api/reports/sales").json()
    w = {x["metric"]: x["id"] for x in sales["config"]["widgets"]}
    data = bea.get("/api/reports/sales/data?days=7").json()["widgets"]
    # (plus the drill Cal sold earlier: 1 x 65, cost 40)
    assert data[w["revenue"]]["value"] == 90 + 65
    assert data[w["units_sold"]]["value"] == 8 + 1
    assert data[w["gross_profit"]]["value"] == 3 * 4 + 5 * 6 + 25  # (price - cost) per unit
    assert data[w["margin_pct"]]["value"] == round(67 / 155 * 100, 2)
    assert data[w["revenue"]]["previous"] == 0
    assert sum(p["value"] for p in data[w["revenue_series"]]["points"]) == 155
    assert data[w["revenue_by_item"]]["rows"][0] == {"name": "Saw", "value": 90}
    low = bea.get("/api/reports/low_stock").json()
    lw = {x["metric"]: x["id"] for x in low["config"]["widgets"]}
    ld = bea.get("/api/reports/low_stock/data").json()["widgets"]
    assert ld[lw["reorder_units"]]["value"] == 2 and ld[lw["reorder_cost"]]["value"] == 12
    # organization A's report knows nothing of B's sales
    a = owner.get("/api/reports/sales/data?days=7").json()["widgets"]
    aw = {x["metric"]: x["id"] for x in owner.get("/api/reports/sales").json()["config"]["widgets"]}
    assert a[aw["revenue"]]["value"] == 0
    # customise: keep two widgets, change a type, rename; invalid widgets are rejected
    widgets = [{"metric": "revenue", "type": "kpi", "size": "sm"},
               {"metric": "units_sold_by_item", "type": "donut", "size": "md", "title": "Bestsellers"}]
    r = bea.put("/api/reports/sales", json={"name": "Weekly sales", "config": {"widgets": widgets, "days": 7}})
    assert r.status_code == 200 and r.json()["name"] == "Weekly sales"
    assert [x["type"] for x in r.json()["config"]["widgets"]] == ["kpi", "donut"]
    bad = {"widgets": [{"metric": "revenue", "type": "line"}]}
    assert bea.put("/api/reports/sales", json={"name": "x", "config": bad}).status_code == 422
    bad = {"widgets": [{"metric": "nope"}]}
    assert bea.put("/api/reports/sales", json={"name": "x", "config": bad}).status_code == 422
    assert len(bea.get("/api/reports/sales/data").json()["widgets"]) == 2
    # live preview of an unsaved configuration (needs edit access to the report)
    draft = {"widgets": [{"id": "w1", "metric": "units_sold", "type": "kpi", "size": "sm"}]}
    pv = bea.post("/api/reports/sales/preview?days=7", json=draft)
    assert pv.status_code == 200 and pv.json()["widgets"]["w1"]["value"] == 9
    cal = signed_in("cal@shopb.com", "cal-password-1")
    assert cal.post("/api/reports/inventory/preview", json=draft).status_code == 403
    # export and reset
    x = bea.get("/api/reports/sales/export?format=xlsx")
    assert x.status_code == 200 and x.content[:2] == b"PK"
    assert "Bestsellers" in bea.get("/api/reports/sales/export?format=csv").text
    assert bea.post("/api/reports/sales/reset").json()["name"] == "Sales"
    # metric catalogue
    m = bea.get("/api/reports/metrics").json()
    assert len(m["metrics"]) >= 40 and {"kpi", "line", "bar", "donut", "table"} <= {
        t for x in m["metrics"] for t in x["types"]}


def test_money_hidden_in_reports_without_price_permission(owner, org_b):
    cal = signed_in("cal@shopb.com", "cal-password-1")
    bea = signed_in("bea@shopb.com", "bea-password-1")
    cal_id = next(u["id"] for u in bea.get("/api/users").json() if u["email"] == "cal@shopb.com")
    bea.put(f"/api/users/{cal_id}", json={"permission_overrides": {}})
    cfg = cal.get("/api/reports/inventory").json()["config"]
    w = {x["metric"]: x["id"] for x in cfg["widgets"]}
    d = cal.get("/api/reports/inventory/data").json()["widgets"]
    assert "hidden" in d[w["stock_value_cost"]] and "value" in d[w["units_total"]]
    assert cal.put("/api/reports/inventory", json={"name": "x", "config": cfg}).status_code == 403


def test_platform_console(owner, org_b):
    ov = owner.get("/api/platform/overview?days=7").json()
    names = {o["name"]: o for o in ov["organizations"]}
    assert {"My organization", "Shop B"} <= set(names)
    b = names["Shop B"]
    assert b["kpis"]["revenue"]["value"] == 155 and b["kpis"]["items_count"]["value"] == 2
    assert ov["totals"]["revenue"]["value"] >= 155
    assert ov["totals"]["organizations"] == len(ov["organizations"])
    assert len(ov["series"]["revenue"]) == 7
    d = owner.get(f"/api/platform/organizations/{b['id']}?days=7").json()
    assert d["kpis"]["units_sold"]["value"] == 9
    assert d["tables"]["movements_table"]["rows"]
    assert d["breakdowns"]["revenue_by_item"]["rows"][0] == {"name": "Saw", "value": 90}
    assert {r["name"] for r in d["counts"]["roles"]} >= {"Manager", "Staff", "Viewer", "Counter"}
    # an extra administrator
    r = owner.post(f"/api/platform/organizations/{b['id']}/admins",
                   json={"name": "Ben", "email": "ben@shopb.com", "password": "ben-password-1"})
    assert r.status_code == 201
    ben = signed_in("ben@shopb.com", "ben-password-1")
    assert ben.get("/api/auth/me").json()["role"] == "admin"
    assert any(c["name"] == "Tools" for c in ben.get("/api/categories").json())
    # nobody else can use the console
    assert ben.get("/api/platform/overview").status_code == 403
    assert owner.get("/api/platform/model").json()["model_weights"]
