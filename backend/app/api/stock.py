"""Stock operations: per-location stock and lots, receive, sell, write off, transfer, expiry, stock-takes."""

from datetime import UTC, date, datetime

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import (
    STOCKTAKE,
    InventoryItem,
    StockLot,
    StockTake,
    StockTakeLine,
    StorageLocation,
    User,
)
from ..permissions import EDIT, VIEW, can, require
from ..schemas import CountIn, ReceiveIn, SellIn, StockTakeIn, TransferIn, WriteoffIn
from ..serializers import item_out
from ..services import audit
from ..services.barcodes import find_item
from ..services.runtime_settings import get_settings
from ..services.stock_service import ANY, StockError, StockService

router = APIRouter(prefix="/api", tags=["stock"])
viewer, editor = require("inventory", VIEW), require("inventory", EDIT)


def _item(db: Session, item_id: int) -> InventoryItem:
    item = db.get(InventoryItem, item_id)
    if not item:
        raise HTTPException(404, "Item not found")
    return item


def _done(
    db: Session,
    user: User,
    item: InventoryItem,
    action: str,
    summary: str,
    request: Request,
    changes: dict | None = None,
):
    db.commit()
    audit.record(db, user, action, item, summary, changes or {"quantity": [None, item.quantity]}, request)
    return item_out(item, can(user, "inventory.prices", VIEW))


def _run(db: Session, fn):
    try:
        return fn()
    except StockError as e:
        db.rollback()
        raise HTTPException(422, str(e))


# ---------------------------------------------------------------- one item
@router.get("/inventory/{item_id}/stock")
def item_stock(item_id: int, db: Session = Depends(get_db), _=Depends(viewer)):
    """Where the item is: quantity per storage location, with its batches and expiry dates."""
    item = _item(db, item_id)
    levels = StockService(db).levels(item)
    db.commit()  # (reconciling old items may have created their first lot)
    return {"item_id": item.id, "quantity": item.quantity, "unit": item.unit, "locations": levels}


@router.post("/inventory/{item_id}/receive")
def receive(
    item_id: int,
    body: ReceiveIn,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(require("inventory.receive", EDIT)),
):
    item = _item(db, item_id)
    if body.unit_cost is not None and body.update_cost and not can(user, "inventory.prices", EDIT):
        raise HTTPException(403, "You don't have permission to change prices")
    old = item.quantity
    _run(
        db,
        lambda: StockService(db).receive(
            item,
            body.quantity,
            body.location_id,
            body.unit_cost,
            body.lot_code,
            body.expiry_date,
            body.reference,
            body.update_cost,
            user.id,
        ),
    )
    extra = "".join(
        [
            f", batch {body.lot_code}" if body.lot_code else "",
            f", expires {body.expiry_date}" if body.expiry_date else "",
        ]
    )
    return _done(
        db,
        user,
        item,
        "stock.receive",
        f"Received {body.quantity} {item.unit} of {item.display_name}{extra}",
        request,
        {"quantity": [old, item.quantity]},
    )


@router.post("/inventory/{item_id}/sell")
def sell(
    item_id: int, body: SellIn, request: Request, db: Session = Depends(get_db), user: User = Depends(editor)
):
    item = _item(db, item_id)
    old = item.quantity
    loc = body.location_id if body.location_id is not None else ANY
    _run(db, lambda: StockService(db).sell(item, body.quantity, loc, body.reason, user.id))
    return _done(
        db,
        user,
        item,
        "stock.sell",
        f"Sold {body.quantity} {item.unit} of {item.display_name}",
        request,
        {"quantity": [old, item.quantity]},
    )


@router.post("/inventory/{item_id}/writeoff")
def writeoff(
    item_id: int,
    body: WriteoffIn,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(require("inventory.writeoff", EDIT)),
):
    item = _item(db, item_id)
    old = item.quantity
    loc = ANY if body.any_location else body.location_id
    _run(db, lambda: StockService(db).writeoff(item, body.quantity, loc, body.reason, body.note, user.id))
    return _done(
        db,
        user,
        item,
        "stock.writeoff",
        f"Wrote off {body.quantity} {item.unit} of {item.display_name} ({body.reason})",
        request,
        {"quantity": [old, item.quantity]},
    )


@router.post("/inventory/{item_id}/transfer")
def transfer(
    item_id: int,
    body: TransferIn,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(require("inventory.transfer", EDIT)),
):
    item = _item(db, item_id)
    tx = _run(
        db,
        lambda: StockService(db).transfer(
            item, body.quantity, body.from_location_id, body.to_location_id, user.id
        ),
    )
    return _done(
        db,
        user,
        item,
        "stock.transfer",
        f"{item.display_name}: {tx.reason}",
        request,
        {"from": [None, tx.location_id], "to": [None, tx.to_location_id], "units": [None, body.quantity]},
    )


# ---------------------------------------------------------------- expiry
@router.get("/stock/expiring")
def expiring(
    days: int | None = Query(None, ge=0, le=3650), db: Session = Depends(get_db), user: User = Depends(viewer)
):
    """Batches that expire within `days` (default: the organization's warning period) or already expired."""
    days = days if days is not None else get_settings(db)["expiry_warning_days"]
    prices = can(user, "inventory.prices", VIEW)
    today = date.today()
    out = []
    for lot in StockService(db).expiring(days, today):
        item = lot.item
        out.append(
            {
                "lot_id": lot.id,
                "item_id": item.id,
                "item_name": item.display_name,
                "unit": item.unit,
                "location_name": lot.location.name if lot.location else None,
                "lot_code": lot.lot_code,
                "expiry_date": lot.expiry_date,
                "days_left": (lot.expiry_date - today).days,
                "quantity": lot.quantity,
                "value": round(lot.quantity * (item.cost_price or 0), 2) if prices else None,
            }
        )
    return {"days": days, "lots": out}


# ---------------------------------------------------------------- stock-takes
def _take_out(st: StockTake, prices: bool) -> dict:
    lines = [
        {
            "id": ln.id,
            "item_id": ln.item_id,
            "item_name": ln.item_name,
            "expected": ln.expected,
            "counted": ln.counted,
            "difference": None if ln.counted is None else ln.counted - ln.expected,
            "unit": ln.item.unit if ln.item else "pcs",
            "barcode": ln.item.barcode if ln.item else None,
            "value": (
                None
                if ln.counted is None or not prices
                else round((ln.counted - ln.expected) * ln.unit_cost, 2)
            ),
        }
        for ln in st.lines
    ]
    counted = [ln for ln in lines if ln["counted"] is not None]
    return {
        "id": st.id,
        "location_id": st.location_id,
        "location_name": st.location.name if st.location else "All locations",
        "status": st.status,
        "note": st.note,
        "created_at": st.created_at,
        "applied_at": st.applied_at,
        "lines": lines,
        "counted": len(counted),
        "total": len(lines),
        "differences": sum(1 for ln in counted if ln["difference"]),
        "value_difference": round(sum(ln["value"] or 0 for ln in counted), 2) if prices else None,
    }


def _get_take(db: Session, sid: int) -> StockTake:
    st = db.get(StockTake, sid)
    if not st:
        raise HTTPException(404, "Stock-take not found")
    return st


taker = require("inventory.stocktake", EDIT)


@router.get("/stocktakes")
def list_takes(db: Session = Depends(get_db), user: User = Depends(require("inventory.stocktake"))):
    prices = can(user, "inventory.prices", VIEW)
    return [
        {k: v for k, v in _take_out(st, prices).items() if k != "lines"}
        for st in db.scalars(select(StockTake).order_by(StockTake.id.desc()).limit(100))
    ]


@router.post("/stocktakes", status_code=201)
def start_take(
    body: StockTakeIn, request: Request, db: Session = Depends(get_db), user: User = Depends(taker)
):
    """Lists every item at the location (or every item) with the quantity the system expects."""
    if body.location_id is not None and not db.get(StorageLocation, body.location_id):
        raise HTTPException(422, "Storage location does not exist")
    stock = StockService(db)
    st = StockTake(location_id=body.location_id, note=body.note, created_by=user.id)
    db.add(st)
    db.flush()
    if body.location_id is None:
        items = list(db.scalars(select(InventoryItem).order_by(InventoryItem.name)))
    else:  # items stored there + items whose home is there (they may be at 0)
        at = {
            lot.item_id
            for lot in db.scalars(
                select(StockLot).where(StockLot.location_id == body.location_id, StockLot.quantity > 0)
            )
        }
        items = list(
            db.scalars(
                select(InventoryItem)
                .where((InventoryItem.location_id == body.location_id) | InventoryItem.id.in_(at))
                .order_by(InventoryItem.name)
            )
        )
    for item in items:
        expected = item.quantity if body.location_id is None else stock.level(item, body.location_id)
        st.lines.append(
            StockTakeLine(
                item_id=item.id,
                item_name=item.display_name,
                expected=expected,
                unit_cost=item.cost_price or 0,
            )
        )
    db.commit()
    audit.record(
        db,
        user,
        "stocktake.start",
        st,
        f"Started a stock-take of {st.location.name if st.location else 'all locations'}"
        f" ({len(st.lines)} items)",
        request=request,
    )
    return _take_out(st, can(user, "inventory.prices", VIEW))


@router.get("/stocktakes/{sid}")
def get_take(sid: int, db: Session = Depends(get_db), user: User = Depends(require("inventory.stocktake"))):
    return _take_out(_get_take(db, sid), can(user, "inventory.prices", VIEW))


def _open(st: StockTake):
    if st.status != "open":
        raise HTTPException(409, f"This stock-take is already {st.status}")


@router.put("/stocktakes/{sid}/counts")
def save_counts(sid: int, body: CountIn, db: Session = Depends(get_db), user: User = Depends(taker)):
    st = _get_take(db, sid)
    _open(st)
    lines = {ln.id: ln for ln in st.lines}
    for lid, n in body.counts.items():
        if lid not in lines:
            raise HTTPException(422, f"Line {lid} is not part of this stock-take")
        if n is not None and n < 0:
            raise HTTPException(422, "A count cannot be negative")
        lines[lid].counted = n
    db.commit()
    return _take_out(st, can(user, "inventory.prices", VIEW))


@router.post("/stocktakes/{sid}/scan")
def scan(
    sid: int,
    code: str = Query(..., min_length=1, max_length=64),
    db: Session = Depends(get_db),
    user: User = Depends(taker),
):
    """Counting by scanning: each scan adds one to the item's count (items not on the list are added)."""
    st = _get_take(db, sid)
    _open(st)
    item = find_item(db, code)
    if not item:
        raise HTTPException(404, "No item has this barcode")
    line = next((ln for ln in st.lines if ln.item_id == item.id), None)
    if line is None:
        expected = item.quantity if st.location_id is None else StockService(db).level(item, st.location_id)
        line = StockTakeLine(
            item_id=item.id, item_name=item.display_name, expected=expected, unit_cost=item.cost_price or 0
        )
        st.lines.append(line)
    line.counted = (line.counted or 0) + 1
    db.commit()
    return {
        "line_id": line.id,
        "item_name": line.item_name,
        "counted": line.counted,
        "take": _take_out(st, can(user, "inventory.prices", VIEW)),
    }


@router.post("/stocktakes/{sid}/apply")
def apply_take(sid: int, request: Request, db: Session = Depends(get_db), user: User = Depends(taker)):
    """Sets every counted item to its count. Losses are recorded as stock-take shrinkage (not sales)."""
    st = _get_take(db, sid)
    _open(st)
    stock, changed, value = StockService(db), 0, 0.0
    try:
        for ln in st.lines:
            if ln.counted is None or ln.item is None:
                continue
            item = ln.item
            if st.location_id is None:
                tx = stock.set_total(item, ln.counted, f"Stock-take #{st.id}", STOCKTAKE, user.id)
            else:
                tx = stock.set_level(
                    item, st.location_id, ln.counted, f"Stock-take #{st.id}", STOCKTAKE, STOCKTAKE, user.id
                )
            if tx:
                changed += 1
                value += (ln.counted - ln.expected) * (ln.unit_cost or 0)
        st.status, st.applied_at = "applied", datetime.now(UTC)
        db.commit()
    except StockError as e:
        db.rollback()
        raise HTTPException(422, str(e))
    audit.record(
        db,
        user,
        "stocktake.apply",
        st,
        f"Applied stock-take #{st.id}: {changed} item(s) corrected, value difference {value:+.2f}",
        request=request,
    )
    return _take_out(st, can(user, "inventory.prices", VIEW))


@router.post("/stocktakes/{sid}/cancel")
def cancel_take(sid: int, request: Request, db: Session = Depends(get_db), user: User = Depends(taker)):
    st = _get_take(db, sid)
    _open(st)
    st.status = "cancelled"
    db.commit()
    audit.record(db, user, "stocktake.cancel", st, f"Cancelled stock-take #{st.id}", request=request)
    return _take_out(st, can(user, "inventory.prices", VIEW))
