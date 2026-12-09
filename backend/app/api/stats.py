from collections import defaultdict
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import (
    Category,
    InventoryItem,
    InventoryTransaction,
    RecognitionOperation,
    StorageLocation,
    User,
)
from ..permissions import VIEW, effective, require
from ..serializers import item_out, op_out, tx_out
from ..services.inventory_service import InventoryService

router = APIRouter(prefix="/api", tags=["stats"])


@router.get("/stats")
def stats(days: int = Query(14, ge=2, le=90), db: Session = Depends(get_db),
          user: User = Depends(require("dashboard"))):
    """Dashboard summary - everything is computed from the database.
    Sections the user may not see are left out (the page hides them too)."""
    perms = effective(user)
    prices = perms["inventory.prices"] >= VIEW
    inv = InventoryService(db)
    cats = {c.id: c for c in db.scalars(select(Category))}
    by_status = dict(db.execute(
        select(RecognitionOperation.status, func.count()).group_by(RecognitionOperation.status)).all())
    since = (datetime.now(UTC) - timedelta(days=days - 1)).replace(hour=0, minute=0, second=0,
                                                                    microsecond=0)
    per_day: dict[str, dict] = defaultdict(lambda: {"changes": 0, "net": 0})
    for t in db.scalars(select(InventoryTransaction).where(InventoryTransaction.created_at >= since)):
        d = per_day[t.created_at.strftime("%Y-%m-%d")]
        d["changes"] += 1
        d["net"] += t.difference
    series = [{"date": (day := (since + timedelta(days=i)).strftime("%Y-%m-%d")),
               **per_day.get(day, {"changes": 0, "net": 0})} for i in range(days)]
    by_category = [{"name": n, "units": int(u)} for n, u in db.execute(
        select(Category.name, func.coalesce(func.sum(InventoryItem.quantity), 0))
        .join(InventoryItem, InventoryItem.category_id == Category.id)
        .group_by(Category.id).order_by(func.sum(InventoryItem.quantity).desc()))]
    by_location = [{"name": n or "No location", "units": int(u)} for n, u in db.execute(
        select(StorageLocation.name, func.coalesce(func.sum(InventoryItem.quantity), 0))
        .select_from(InventoryItem)
        .join(StorageLocation, InventoryItem.location_id == StorageLocation.id, isouter=True)
        .group_by(StorageLocation.id).order_by(func.sum(InventoryItem.quantity).desc()))]
    ops = db.scalars(select(RecognitionOperation).order_by(RecognitionOperation.id.desc()).limit(6))
    out = {
        "items_total": db.scalar(select(func.count(InventoryItem.id))) or 0,
        "units_total": db.scalar(select(func.coalesce(func.sum(InventoryItem.quantity), 0))) or 0,
        "categories_total": db.scalar(select(func.count(Category.id))) or 0,
        "locations_total": db.scalar(select(func.count(StorageLocation.id))) or 0,
        "stock_value": round(float(db.scalar(select(func.coalesce(
            func.sum(InventoryItem.quantity * InventoryItem.cost_price), 0))) or 0), 2) if prices else None,
        "operations": by_status,
        "low_stock": [item_out(i, prices) for i in inv.low_stock()],
        "recent_changes": [tx_out(c, prices) for c in inv.history(limit=8)],
        "recent_operations": [op_out(o, cats).model_dump(mode="json") for o in ops],
        "changes_series": series,
        "by_category": by_category,
        "by_location": by_location,
    }
    sections = {
        "dashboard.kpis": ("items_total", "units_total", "categories_total", "locations_total",
                           "stock_value", "operations"),
        "dashboard.charts": ("changes_series", "by_category", "by_location"),
        "dashboard.activity": ("recent_changes", "recent_operations"),
        "dashboard.low_stock": ("low_stock",),
    }
    for key, fields in sections.items():
        if perms[key] < VIEW:
            for f in fields:
                out[f] = None
    return out
