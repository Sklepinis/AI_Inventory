"""Per-tab and per-view permissions.

Every tab and view has a level: 0 = hidden, 1 = view, 2 = edit.
A user's levels come from their access role, then their personal overrides.
A view never exceeds its tab (a view of a hidden tab is hidden), and a view that is
not set explicitly follows its tab. Admins and the platform owner have every permission;
managing users and roles is reserved for them.
"""

from fastapi import Depends, HTTPException

from .models import ADMIN, OWNER, User

HIDDEN, VIEW, EDIT = 0, 1, 2

# key, label, description, highest meaningful level
CATALOG: list[dict] = [
    {"key": "dashboard", "label": "Overview", "max": VIEW, "views": [
        ("kpis", "Summary cards", "Totals at the top of the overview"),
        ("charts", "Charts", "Stock changes, stock by category and location"),
        ("activity", "Recent activity", "Latest stock changes and recognitions"),
        ("low_stock", "Low stock list", "Items below their minimum"),
    ]},
    {"key": "inventory", "label": "Inventory", "max": EDIT, "views": [
        ("delete", "Delete items", "Remove items from the inventory (their history is kept)"),
        ("receive", "Receive deliveries", "Book incoming stock with batch, expiry and delivery cost"),
        ("transfer", "Transfer between locations", "Move stock from one storage location to another"),
        ("writeoff", "Write off stock", "Remove damaged, expired or lost stock (not a sale)"),
        ("stocktake", "Stock-take", "Count a location and correct the differences"),
        ("prices", "Prices & stock value", "Cost and sale prices; edit = change prices"),
        ("export", "Export", "Download the inventory as CSV / Excel", VIEW),
    ]},
    {"key": "recognition", "label": "AI recognition", "max": EDIT, "views": [
        ("camera", "Camera capture", "Take photos with the device camera"),
        ("confirm", "Confirm into inventory", "Apply recognised counts to stock (edit)"),
    ]},
    {"key": "monitoring", "label": "Camera monitoring", "max": EDIT, "views": []},
    {"key": "recognition_history", "label": "Recognition history", "max": EDIT, "views": [
        ("export", "Export", "Download recognition history", VIEW),
    ]},
    {"key": "inventory_history", "label": "Inventory history", "max": VIEW, "views": [
        ("export", "Export", "Download stock change history", VIEW),
    ]},
    {"key": "reports", "label": "Reports", "max": EDIT, "views": [
        ("inventory", "Inventory overview report", "View; edit = customise its widgets"),
        ("sales", "Sales report", "View; edit = customise its widgets"),
        ("movements", "Stock movements report", "View; edit = customise its widgets"),
        ("low_stock", "Low stock & reorder report", "View; edit = customise its widgets"),
        ("recognition", "AI recognition report", "View; edit = customise its widgets"),
        ("team", "Team activity report", "View; edit = customise its widgets"),
    ]},
    {"key": "categories", "label": "Categories", "max": EDIT, "views": [
        ("teach", "Teach the AI new items", "Photograph an item and mark it so the AI can learn it"),
    ]},
    {"key": "locations", "label": "Storage locations", "max": EDIT, "views": []},
    {"key": "settings", "label": "Settings", "max": EDIT, "views": [
        ("recognition", "Recognition settings", "Confidence threshold, filters"),
        ("training", "Training data", "Download confirmed photos for model training", VIEW),
    ]},
]


def _flatten() -> dict[str, dict]:
    out = {}
    for tab in CATALOG:
        out[tab["key"]] = {"label": tab["label"], "parent": None, "max": tab["max"]}
        for v in tab["views"]:
            vmax = v[3] if len(v) > 3 else tab["max"]
            out[f"{tab['key']}.{v[0]}"] = {"label": v[1], "parent": tab["key"], "max": min(vmax, tab["max"])}
    return out


KEYS = _flatten()


def catalog_out() -> list[dict]:
    return [
        {"key": t["key"], "label": t["label"], "max": t["max"],
         "views": [{"key": f"{t['key']}.{v[0]}", "label": v[1], "description": v[2],
                    "max": KEYS[f"{t['key']}.{v[0]}"]["max"]} for v in t["views"]]}
        for t in CATALOG
    ]


def clean(perms: dict | None) -> dict[str, int]:
    """Keeps known keys with a valid level (capped at the key's maximum)."""
    out = {}
    for k, v in (perms or {}).items():
        if k in KEYS and isinstance(v, int) and not isinstance(v, bool):
            out[k] = max(HIDDEN, min(v, KEYS[k]["max"]))
    return out


def resolve(role_perms: dict | None, overrides: dict | None = None) -> dict[str, int]:
    explicit = {**clean(role_perms), **clean(overrides)}
    out: dict[str, int] = {}
    for k, meta in KEYS.items():  # tabs come before their views
        parent = meta["parent"]
        if parent is None:
            out[k] = explicit.get(k, HIDDEN)
        else:
            out[k] = min(explicit.get(k, out[parent]), out[parent], meta["max"])
    return out


def is_admin(user: User) -> bool:
    return user.role in (ADMIN, OWNER)


def effective(user: User) -> dict[str, int]:
    if is_admin(user):
        return {k: m["max"] for k, m in KEYS.items()}
    role_perms = user.access_role.permissions if user.access_role else {}
    return resolve(role_perms, user.permission_overrides)


def can(user: User, key: str, level: int = VIEW) -> bool:
    return effective(user).get(key, HIDDEN) >= level


def require(key: str, level: int = VIEW):
    """FastAPI dependency: 403 unless the signed-in user has `level` on `key`."""
    from .security import current_user  # avoid an import cycle

    def dep(user: User = Depends(current_user)) -> User:
        if not can(user, key, level):
            what = "change" if level >= EDIT else "see"
            raise HTTPException(403, f"You don't have permission to {what} '{KEYS[key]['label']}'")
        return user

    return dep


def _all(level: int) -> dict[str, int]:
    return {k: min(level, m["max"]) for k, m in KEYS.items() if m["parent"] is None}


# access roles every new organization starts with (admins can edit or delete them)
DEFAULT_ROLES = [
    ("Manager", "Everything except managing users", _all(EDIT)),
    ("Staff", "Day-to-day stock work: inventory, recognition, monitoring", {
        **_all(VIEW), "inventory": EDIT, "inventory.delete": HIDDEN, "inventory.prices": VIEW,
        "recognition": EDIT, "monitoring": EDIT,
        "recognition_history": EDIT, "reports.sales": HIDDEN, "reports.team": HIDDEN,
        "settings": HIDDEN,
    }),
    ("Viewer", "Read-only access, no prices", {
        **_all(VIEW), "inventory.prices": HIDDEN, "recognition": HIDDEN, "monitoring": HIDDEN,
        "reports.sales": HIDDEN, "settings": HIDDEN,
    }),
]
