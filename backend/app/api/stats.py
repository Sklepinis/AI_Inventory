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
)
from ..serializers import item_out, op_out, tx_out
from ..services.inventory_service import InventoryService

router = APIRouter(prefix="/api", tags=["stats"])


@router.get("/stats")
def stats(days: int = Query(14, ge=2, le=90), db: Session = Depends(get_db)):
    """Dashboard summary - everything is computed from the database."""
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
    return {
        "items_total": db.scalar(select(func.count(InventoryItem.id))) or 0,
        "units_total": db.scalar(select(func.coalesce(func.sum(InventoryItem.quantity), 0))) or 0,
        "categories_total": db.scalar(select(func.count(Category.id))) or 0,
        "locations_total": db.scalar(select(func.count(StorageLocation.id))) or 0,
        "operations": by_status,
        "low_stock": [item_out(i) for i in inv.low_stock()],
        "recent_changes": [tx_out(c) for c in inv.history(limit=8)],
        "recent_operations": [op_out(o, cats).model_dump(mode="json") for o in ops],
        "changes_series": series,
        "by_category": by_category,
        "by_location": by_location,
    }
