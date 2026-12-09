from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import Category, InventoryTransaction, RecognitionOperation, User
from ..permissions import VIEW, can, require
from ..schemas import TransactionOut
from ..serializers import tx_out
from ..services.export_service import ExportService
from ..services.inventory_service import InventoryService

router = APIRouter(prefix="/api", tags=["history"])
OpType = Literal["recognition", "manual"]


@router.get("/history", response_model=list[TransactionOut])
def history(item_id: int | None = None, op_type: OpType | None = None,
            date_from: datetime | None = None, date_to: datetime | None = None,
            db: Session = Depends(get_db), user: User = Depends(require("inventory_history"))):
    prices = can(user, "inventory.prices", VIEW)
    return [tx_out(c, prices) for c in InventoryService(db).history(item_id, op_type, date_from, date_to)]


@router.get("/history/{tx_id}", response_model=TransactionOut)
def history_item(tx_id: int, db: Session = Depends(get_db),
                 user: User = Depends(require("inventory_history"))):
    tx = db.get(InventoryTransaction, tx_id)
    if not tx:
        raise HTTPException(404, "History entry not found")
    return tx_out(tx, can(user, "inventory.prices", VIEW))


def _file(rows: list[dict], fmt: str, name: str) -> Response:
    if not rows:
        raise HTTPException(404, "Nothing to export")
    if fmt == "xlsx":
        return Response(ExportService.to_xlsx(rows),
                        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                        headers={"Content-Disposition": f'attachment; filename="{name}.xlsx"'})
    return Response(ExportService.to_csv(rows), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="{name}.csv"'})


@router.get("/export/inventory")
def export_inventory(format: Literal["csv", "xlsx"] = "csv", q: str | None = None,
                     category_id: int | None = None, location_id: int | None = None,
                     low_stock: bool = False, db: Session = Depends(get_db),
                     user: User = Depends(require("inventory.export"))):
    prices = can(user, "inventory.prices", VIEW)
    rows = []
    for i in InventoryService(db).search_all(q, category_id, location_id, low_stock):
        row = {"ID": i.id, "Name": i.name, "Description": i.description,
               "Category": i.category.name, "Storage location": i.location.name if i.location else "",
               "Quantity": i.quantity, "Minimum quantity": i.min_quantity,
               "Low stock": "Yes" if i.min_quantity > 0 and i.quantity < i.min_quantity else "No"}
        if prices:
            row |= {"Cost price": i.cost_price or 0, "Sale price": i.sale_price or 0,
                    "Stock value (cost)": round((i.cost_price or 0) * i.quantity, 2)}
        row |= {"Created": i.created_at.strftime("%Y-%m-%d %H:%M"),
                "Updated": i.updated_at.strftime("%Y-%m-%d %H:%M")}
        rows.append(row)
    return _file(rows, format, "inventory")


@router.get("/export/history")
def export_history(format: Literal["csv", "xlsx"] = "csv", item_id: int | None = None,
                   op_type: OpType | None = None, date_from: datetime | None = None,
                   date_to: datetime | None = None, db: Session = Depends(get_db),
                   _=Depends(require("inventory_history.export"))):
    rows = [{"Date": c.created_at.strftime("%Y-%m-%d %H:%M:%S"), "Item": c.item_name,
             "Previous quantity": c.old_quantity, "New quantity": c.new_quantity,
             "Difference": c.difference,
             "Type": "Recognition" if c.op_type == "recognition" else "Manual",
             "Reason": c.reason, "Recognition operation": c.operation_id or "",
             "User": (c.user.name or c.user.email) if c.user else ""}
            for c in InventoryService(db).history(item_id, op_type, date_from, date_to)]
    return _file(rows, format, "inventory_history")


@router.get("/export/recognition")
def export_recognition(format: Literal["csv", "xlsx"] = "csv", db: Session = Depends(get_db),
                       _=Depends(require("recognition_history.export"))):
    cats = {c.id: c.name for c in db.scalars(select(Category))}
    rows = []
    for o in db.scalars(select(RecognitionOperation).order_by(RecognitionOperation.id.desc())):
        live = [d for d in o.detections if not d.removed]
        counts: dict[str, int] = {}
        for d in live:
            n = cats.get(d.category_id, f"? {d.class_name}")
            counts[n] = counts.get(n, 0) + d.quantity
        rows.append({"ID": o.id, "Date": o.created_at.strftime("%Y-%m-%d %H:%M:%S"),
                     "Status": o.status, "Source": o.source, "Model": o.model_version or "",
                     "Objects detected": len(live),
                     "Quantities": "; ".join(f"{n}: {c}" for n, c in sorted(counts.items())),
                     "Error": o.error or ""})
    return _file(rows, format, "recognition_history")
