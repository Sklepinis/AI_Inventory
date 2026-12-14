"""Reports: six customisable reports built from widgets.

A widget shows one metric in one display type (KPI tile, line, bar, donut or table).
Every metric is computed from the organization's own data (the session is already
limited to one organization), for a period with an equally long previous period for
comparison, optionally limited to one category and/or storage location.
A stock decrease counts as a sale, valued at the prices recorded with the change.
"""

import uuid
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from ..models import (
    CONFIRMED,
    FAILED,
    RECEIVE,
    SALE,
    STOCKTAKE,
    WRITEOFF,
    InventoryItem,
    InventoryTransaction,
    RecognitionOperation,
    StockLot,
)

MOVEMENT_LABEL = {"receive": "Received", "sale": "Sold", "transfer": "Transferred", "writeoff": "Written off",
                  "stocktake": "Stock-take", "adjust": "Correction", "count": "AI count"}

SIZES = ("sm", "third", "md", "lg", "full")  # 1/4, 1/3, 1/2, 2/3, full width
TYPES_BY_KIND = {"kpi": ["kpi"], "series": ["line", "bar"], "breakdown": ["bar", "donut", "table"],
                 "table": ["table"]}
PERIODS = (7, 30, 90, 365)

# key -> (label, kind, group, format: number | money | percent)
METRICS: dict[str, tuple[str, str, str, str]] = {
    # inventory (current stock)
    "items_count": ("Items", "kpi", "Inventory", "number"),
    "units_total": ("Units in stock", "kpi", "Inventory", "number"),
    "stock_value_cost": ("Stock value (cost)", "kpi", "Inventory", "money"),
    "stock_value_retail": ("Stock value (sale price)", "kpi", "Inventory", "money"),
    "potential_profit": ("Potential profit in stock", "kpi", "Inventory", "money"),
    "units_by_category": ("Units by category", "breakdown", "Inventory", "number"),
    "units_by_location": ("Units by storage location", "breakdown", "Inventory", "number"),
    "value_by_category": ("Stock value by category", "breakdown", "Inventory", "money"),
    "value_by_location": ("Stock value by location", "breakdown", "Inventory", "money"),
    "top_value_table": ("Most valuable items", "table", "Inventory", "money"),
    "inventory_table": ("All items", "table", "Inventory", "number"),
    # sales (stock decreases)
    "revenue": ("Revenue", "kpi", "Sales", "money"),
    "gross_profit": ("Gross profit", "kpi", "Sales", "money"),
    "units_sold": ("Units sold", "kpi", "Sales", "number"),
    "margin_pct": ("Profit margin", "kpi", "Sales", "percent"),
    "sales_count": ("Sales", "kpi", "Sales", "number"),
    "avg_sale_value": ("Average sale", "kpi", "Sales", "money"),
    "revenue_series": ("Revenue over time", "series", "Sales", "money"),
    "profit_series": ("Profit over time", "series", "Sales", "money"),
    "units_sold_series": ("Units sold over time", "series", "Sales", "number"),
    "revenue_by_category": ("Revenue by category", "breakdown", "Sales", "money"),
    "revenue_by_item": ("Top items by revenue", "breakdown", "Sales", "money"),
    "units_sold_by_item": ("Top items by units sold", "breakdown", "Sales", "number"),
    "profit_by_item": ("Top items by profit", "breakdown", "Sales", "money"),
    "revenue_by_user": ("Revenue by user", "breakdown", "Sales", "money"),
    "sales_table": ("Sales", "table", "Sales", "money"),
    # stock movements
    "movements_count": ("Stock changes", "kpi", "Movements", "number"),
    "units_in": ("Units added", "kpi", "Movements", "number"),
    "units_out": ("Units removed", "kpi", "Movements", "number"),
    "net_change": ("Net change", "kpi", "Movements", "number"),
    "net_change_series": ("Net change over time", "series", "Movements", "number"),
    "movements_series": ("Stock changes over time", "series", "Movements", "number"),
    "units_in_series": ("Units added over time", "series", "Movements", "number"),
    "units_out_series": ("Units removed over time", "series", "Movements", "number"),
    "movements_by_type": ("Changes by type", "breakdown", "Movements", "number"),
    "movements_by_user": ("Changes by user", "breakdown", "Movements", "number"),
    "movements_table": ("Stock changes", "table", "Movements", "number"),
    "units_received": ("Units received", "kpi", "Movements", "number"),
    "receive_cost": ("Cost of deliveries", "kpi", "Movements", "money"),
    "writeoff_units": ("Units written off", "kpi", "Losses & expiry", "number"),
    "writeoff_value": ("Write-off value", "kpi", "Losses & expiry", "money"),
    "shrinkage_value": ("Stock-take shrinkage", "kpi", "Losses & expiry", "money"),
    "writeoffs_by_reason": ("Write-offs by reason", "breakdown", "Losses & expiry", "number"),
    "expiring_count": ("Batches expiring soon", "kpi", "Losses & expiry", "number"),
    "expiring_value": ("Value expiring soon", "kpi", "Losses & expiry", "money"),
    "expired_units": ("Units past expiry", "kpi", "Losses & expiry", "number"),
    "expiring_table": ("Batches expiring soon", "table", "Losses & expiry", "number"),
    # low stock
    "low_stock_count": ("Items below minimum", "kpi", "Low stock", "number"),
    "out_of_stock_count": ("Out of stock", "kpi", "Low stock", "number"),
    "reorder_units": ("Units to reorder", "kpi", "Low stock", "number"),
    "reorder_cost": ("Reorder cost", "kpi", "Low stock", "money"),
    "shortfall_by_category": ("Shortfall by category", "breakdown", "Low stock", "number"),
    "low_stock_table": ("Items to reorder", "table", "Low stock", "number"),
    # AI recognition
    "recognitions_count": ("Recognitions", "kpi", "AI recognition", "number"),
    "confirm_rate": ("Confirmed", "kpi", "AI recognition", "percent"),
    "failed_count": ("Failed recognitions", "kpi", "AI recognition", "number"),
    "avg_objects": ("Objects per photo", "kpi", "AI recognition", "number"),
    "recognitions_series": ("Recognitions over time", "series", "AI recognition", "number"),
    "recognitions_by_status": ("Recognitions by status", "breakdown", "AI recognition", "number"),
    "recognitions_by_source": ("Recognitions by source", "breakdown", "AI recognition", "number"),
    "recognitions_by_user": ("Recognitions by user", "breakdown", "AI recognition", "number"),
    "detected_classes": ("Most detected objects", "breakdown", "AI recognition", "number"),
    "recognition_table": ("Recognitions", "table", "AI recognition", "number"),
    # team
    "active_users": ("Active users", "kpi", "Team", "number"),
    "activity_table": ("Activity per user", "table", "Team", "number"),
}
# metrics that reveal prices or money (hidden without the 'Prices' permission)
# (tables of other formats only drop their money columns)
MONEY = {k for k, m in METRICS.items() if m[3] == "money"} | {"margin_pct"}
MONEY_COLUMNS = {"Cost price", "Sale price", "Unit price", "Revenue", "Profit", "Stock value",
                 "Reorder cost"}


def _w(metric: str, size: str, type_: str | None = None) -> dict:
    return {"id": uuid.uuid4().hex[:8], "metric": metric,
            "type": type_ or TYPES_BY_KIND[METRICS[metric][1]][0], "size": size, "title": None}


def _kpis(*metrics):
    return [_w(m, "sm") for m in metrics]


# key, name, description, default widgets
REPORTS = [
    ("inventory", "Inventory overview", "What is in stock, where it is and what it is worth", lambda: [
        *_kpis("items_count", "units_total", "stock_value_cost", "stock_value_retail"),
        _w("units_by_category", "md"), _w("value_by_category", "md", "donut"),
        _w("units_by_location", "md"), _w("value_by_location", "md", "donut"),
        _w("top_value_table", "full"),
    ]),
    ("sales", "Sales", "Revenue and profit from stock that went out", lambda: [
        *_kpis("revenue", "gross_profit", "units_sold", "margin_pct"),
        _w("revenue_series", "lg"), _w("revenue_by_category", "third", "donut"),
        _w("revenue_by_item", "md"), _w("units_sold_by_item", "md"),
        _w("sales_table", "full"),
    ]),
    ("movements", "Stock movements", "Everything that came in and went out", lambda: [
        *_kpis("movements_count", "units_in", "units_out", "net_change"),
        _w("net_change_series", "lg", "bar"), _w("movements_by_type", "third", "donut"),
        _w("units_in_series", "md"), _w("units_out_series", "md"),
        _w("movements_by_user", "md"), _w("movements_table", "md"),
        *_kpis("units_received", "receive_cost", "writeoff_value", "shrinkage_value"),
        _w("writeoffs_by_reason", "md", "donut"),
    ]),
    ("low_stock", "Low stock & reorder", "Items below their minimum and what restocking costs", lambda: [
        *_kpis("low_stock_count", "out_of_stock_count", "reorder_units", "reorder_cost"),
        _w("shortfall_by_category", "md"), _w("units_out_series", "md"),
        _w("low_stock_table", "full"),
        *_kpis("expiring_count", "expiring_value", "expired_units", "writeoff_units"),
        _w("expiring_table", "full"),
    ]),
    ("recognition", "AI recognition", "How the AI counting is used and how often it is right", lambda: [
        *_kpis("recognitions_count", "confirm_rate", "failed_count", "avg_objects"),
        _w("recognitions_series", "lg"), _w("recognitions_by_status", "third", "donut"),
        _w("detected_classes", "md"), _w("recognitions_by_source", "md", "donut"),
        _w("recognition_table", "full"),
    ]),
    ("team", "Team activity", "Who changed what and how much", lambda: [
        *_kpis("active_users", "movements_count", "recognitions_count", "revenue"),
        _w("movements_by_user", "md"), _w("recognitions_by_user", "md"),
        _w("revenue_by_user", "md"), _w("activity_table", "md"),
    ]),
]
REPORT_KEYS = [r[0] for r in REPORTS]


def default_config(key: str) -> dict:
    spec = next(r for r in REPORTS if r[0] == key)
    return {"widgets": spec[3](), "days": 30, "category_id": None, "location_id": None}


def default_meta(key: str) -> tuple[str, str]:
    spec = next(r for r in REPORTS if r[0] == key)
    return spec[1], spec[2]


SALE_NOTE = "Sales are stock decreases booked as 'sold' (not write-offs, transfers or stock-take losses), valued at the prices recorded at that moment."
HELP: dict[str, tuple[str, str]] = {
    "items_count": ("How many different items are in the inventory now.", "Count of items (matching the filters)"),
    "units_total": ("How many units are in stock now, all items together.", "Σ quantity of every item"),
    "stock_value_cost": ("What the stock on hand cost you.", "Σ (quantity × cost price) over all items"),
    "stock_value_retail": ("What the stock on hand would sell for.", "Σ (quantity × sale price) over all items"),
    "potential_profit": ("Profit you would make by selling all stock at today's prices.",
                         "Stock value (sale price) − Stock value (cost)"),
    "units_by_category": ("Units in stock now, per category.", "Σ quantity, grouped by category"),
    "units_by_location": ("Units in stock now, per storage location.", "Σ quantity, grouped by location"),
    "value_by_category": ("Stock value (cost) per category.", "Σ (quantity × cost price), grouped by category"),
    "value_by_location": ("Stock value (cost) per location.", "Σ (quantity × cost price), grouped by location"),
    "top_value_table": ("The 20 items tying up the most money.", "Sorted by quantity × cost price"),
    "inventory_table": ("Every item with its quantity and value.", "Stock value = quantity × cost price"),
    "revenue": ("Money taken in from stock that went out. " + SALE_NOTE, "Σ (units removed × sale price at the time)"),
    "gross_profit": ("Revenue minus what the sold units cost you. " + SALE_NOTE,
                     "Σ units removed × (sale price − cost price)"),
    "units_sold": ("Units that left the stock. " + SALE_NOTE, "Σ units removed"),
    "margin_pct": ("Share of revenue that is profit.", "Gross profit ÷ Revenue × 100"),
    "sales_count": ("How many stock decreases happened. " + SALE_NOTE, "Count of stock decreases"),
    "avg_sale_value": ("The typical value of one sale.", "Revenue ÷ Number of sales"),
    "revenue_series": ("Revenue per day, week or month.", "Σ (units removed × sale price) per time bucket"),
    "profit_series": ("Gross profit per day, week or month.", "Σ units removed × (sale − cost price) per bucket"),
    "units_sold_series": ("Units sold per day, week or month.", "Σ units removed per time bucket"),
    "revenue_by_category": ("Which categories bring the revenue.", "Revenue grouped by the item's category"),
    "revenue_by_item": ("The 10 items with the highest revenue.", "Revenue grouped by item, top 10"),
    "units_sold_by_item": ("The 10 items sold most often.", "Units removed grouped by item, top 10"),
    "profit_by_item": ("The 10 most profitable items.", "Gross profit grouped by item, top 10"),
    "revenue_by_user": ("Revenue recorded by each person.", "Revenue grouped by the user who made the change"),
    "sales_table": ("The latest 100 sales.", "Revenue = units × unit price; Profit = units × (price − cost)"),
    "movements_count": ("How many times stock quantities changed.", "Count of stock changes (in and out)"),
    "units_in": ("Units added to the stock.", "Σ positive changes"),
    "units_out": ("Units taken out of the stock.", "Σ negative changes (as a positive number)"),
    "net_change": ("Whether stock grew or shrank overall.", "Units added − Units removed"),
    "net_change_series": ("Net change per day, week or month.", "Σ (new − old quantity) per bucket"),
    "movements_series": ("Number of stock changes over time.", "Count of changes per bucket"),
    "units_in_series": ("Units added over time.", "Σ positive changes per bucket"),
    "units_out_series": ("Units removed over time.", "Σ negative changes per bucket"),
    "movements_by_type": ("What kind of stock changes happened: received, sold, transferred, written off, counted...", "Count of changes by movement type"),
    "movements_by_user": ("Who changes the stock most.", "Count of changes grouped by user"),
    "movements_table": ("The latest 100 stock changes.", "Change = new quantity − previous quantity"),
    "low_stock_count": ("Items with fewer units than their minimum.", "Count of items where quantity < minimum"),
    "out_of_stock_count": ("Items with no units left.", "Count of items where quantity = 0"),
    "reorder_units": ("Units needed to bring every item back to its minimum.",
                      "Σ (minimum − quantity) over items below minimum"),
    "reorder_cost": ("What restocking to the minimum would cost.",
                     "Σ (minimum − quantity) × cost price over items below minimum"),
    "shortfall_by_category": ("Missing units per category.", "Σ (minimum − quantity), grouped by category"),
    "units_received": ("Units that arrived in deliveries.", "Σ units of 'received' movements"),
    "receive_cost": ("What the deliveries cost, at the cost entered when receiving.", "Σ units received × delivery cost"),
    "writeoff_units": ("Units removed as damaged, expired, lost or other - not sales.", "Σ units of 'written off' movements"),
    "writeoff_value": ("What the written-off stock had cost.", "Σ units written off × cost price"),
    "shrinkage_value": ("Stock found missing at stock-takes and AI counts (when not counted as sales).", "Σ units missing at counts × cost price"),
    "writeoffs_by_reason": ("Why stock was written off.", "Σ units written off, grouped by reason"),
    "expiring_count": ("Batches that expire within the warning period (Settings) or already expired.", "Count of batches with stock and expiry ≤ today + warning days"),
    "expiring_value": ("What the expiring stock cost.", "Σ units in expiring batches × cost price"),
    "expired_units": ("Units whose expiry date has passed but are still in stock.", "Σ units in batches with expiry < today"),
    "expiring_table": ("Every batch that expires soon, earliest first.", "Days left = expiry date − today"),
    "low_stock_table": ("Every item below its minimum.", "Shortfall = minimum − quantity; cost = shortfall × cost price"),
    "recognitions_count": ("Photos sent to the AI for counting.", "Count of recognition operations"),
    "confirm_rate": ("How often the AI result was accepted (possibly after corrections).",
                     "Confirmed ÷ (Confirmed + Rejected) × 100"),
    "failed_count": ("Recognitions that could not run (e.g. unreadable photo).", "Count of failed operations"),
    "avg_objects": ("Objects the AI counted in a typical photo.", "Objects kept ÷ Photos processed"),
    "recognitions_series": ("Recognitions per day, week or month.", "Count of operations per bucket"),
    "recognitions_by_status": ("What happened to each recognition.", "Count of operations grouped by status"),
    "recognitions_by_source": ("Upload, camera or automatic monitoring.", "Count of operations grouped by source"),
    "recognitions_by_user": ("Who uses AI counting.", "Count of operations grouped by user"),
    "detected_classes": ("What the AI sees most often.", "Σ objects grouped by model class (low confidence = Unknown)"),
    "recognition_table": ("The latest 100 recognitions.", "Objects = detections not removed in the review"),
    "active_users": ("People who changed stock or ran a recognition.",
                     "Count of distinct users with a stock change or recognition"),
    "activity_table": ("What each person did in the period.", "Changes, units sold, revenue and recognitions per user"),
}
assert set(HELP) == set(METRICS), set(METRICS) ^ set(HELP)


def metrics_catalog() -> list[dict]:
    return [{"key": k, "label": m[0], "kind": m[1], "group": m[2], "format": m[3],
             "types": TYPES_BY_KIND[m[1]], "money": k in MONEY,
             "description": HELP[k][0], "formula": HELP[k][1]} for k, m in METRICS.items()]


def validate_config(cfg: dict) -> dict:
    """Cleans a report configuration sent by the browser (unknown values are rejected)."""
    widgets = cfg.get("widgets")
    if not isinstance(widgets, list) or len(widgets) > 40:
        raise ValueError("A report has between 0 and 40 widgets")
    out = []
    for w in widgets:
        m = w.get("metric")
        if m not in METRICS:
            raise ValueError(f"Unknown metric: {m}")
        t = w.get("type") or TYPES_BY_KIND[METRICS[m][1]][0]
        if t not in TYPES_BY_KIND[METRICS[m][1]]:
            raise ValueError(f"'{METRICS[m][0]}' cannot be shown as {t}")
        size = w.get("size") if w.get("size") in SIZES else "md"
        title = (str(w["title"]).strip()[:80] or None) if w.get("title") else None
        out.append({"id": str(w.get("id") or uuid.uuid4().hex[:8])[:16], "metric": m, "type": t,
                    "size": size, "title": title})
    days = cfg.get("days") if cfg.get("days") in PERIODS else 30
    def opt_id(v):
        return int(v) if isinstance(v, int) and not isinstance(v, bool) and v > 0 else None
    return {"widgets": out, "days": days, "category_id": opt_id(cfg.get("category_id")),
            "location_id": opt_id(cfg.get("location_id"))}


# ---------------------------------------------------------------- computation
def _aware(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=UTC)


def _r(v: float) -> float:
    return round(float(v), 2)


@dataclass
class Period:
    start: datetime
    end: datetime

    @property
    def prev(self) -> "Period":
        return Period(self.start - (self.end - self.start), self.start)


def make_period(days: int = 30, date_from: datetime | None = None,
                date_to: datetime | None = None) -> Period:
    if date_from and date_to:
        start = _aware(date_from).replace(hour=0, minute=0, second=0, microsecond=0)
        end = _aware(date_to).replace(hour=0, minute=0, second=0, microsecond=0) + timedelta(days=1)
        if end <= start:
            raise ValueError("The end date must not be before the start date")
        if end - start > timedelta(days=3 * 366):
            raise ValueError("The period can be at most 3 years")
        return Period(start, end)
    end = datetime.now(UTC).replace(hour=0, minute=0, second=0, microsecond=0) + timedelta(days=1)
    return Period(end - timedelta(days=days), end)


@dataclass
class Ctx:
    db: Session
    period: Period
    category_id: int | None = None
    location_id: int | None = None
    prices: bool = True
    _cache: dict = field(default_factory=dict)

    # ---- data, loaded once per request
    def items(self) -> list[InventoryItem]:
        if "items" not in self._cache:
            stmt = select(InventoryItem).options(joinedload(InventoryItem.category),
                                                 joinedload(InventoryItem.location))
            if self.category_id:
                stmt = stmt.where(InventoryItem.category_id == self.category_id)
            if self.location_id:
                stmt = stmt.where(InventoryItem.location_id == self.location_id)
            self._cache["items"] = list(self.db.scalars(stmt).unique())
        return self._cache["items"]

    def all_items(self) -> dict[int, InventoryItem]:
        if "all_items" not in self._cache:
            self._cache["all_items"] = {i.id: i for i in self.db.scalars(
                select(InventoryItem).options(joinedload(InventoryItem.category))).unique()}
        return self._cache["all_items"]

    def _txs(self) -> list[InventoryTransaction]:
        if "txs" not in self._cache:
            stmt = (select(InventoryTransaction).options(joinedload(InventoryTransaction.user))
                    .where(InventoryTransaction.created_at >= self.period.prev.start,
                           InventoryTransaction.created_at < self.period.end)
                    .order_by(InventoryTransaction.created_at, InventoryTransaction.id))
            txs = list(self.db.scalars(stmt))
            if self.category_id or self.location_id:
                keep = {i.id for i in self.items()}
                txs = [t for t in txs if t.item_id in keep]
            self._cache["txs"] = txs
        return self._cache["txs"]

    def txs(self, prev: bool = False) -> list[InventoryTransaction]:
        p = self.period.prev if prev else self.period
        return [t for t in self._txs() if p.start <= _aware(t.created_at) < p.end]

    def sales(self, prev: bool = False) -> list[InventoryTransaction]:
        return [t for t in self.txs(prev) if t.difference < 0 and (t.movement or SALE) == SALE]

    def of(self, movement: str, prev: bool = False) -> list[InventoryTransaction]:
        return [t for t in self.txs(prev) if t.movement == movement]

    def lots(self) -> list[StockLot]:
        """Lots with stock of the filtered items (stock per location, batches, expiry)."""
        if "lots" not in self._cache:
            keep = {i.id: i for i in self.items()}
            lots = [lot for lot in self.db.scalars(select(StockLot).options(joinedload(StockLot.location))
                                                   .where(StockLot.quantity > 0)) if lot.item_id in keep]
            if self.location_id:
                lots = [lot for lot in lots if lot.location_id == self.location_id]
            self._cache["lots"] = lots
        return self._cache["lots"]

    def by_location(self) -> list[tuple[str, InventoryItem, int]]:
        """(location name, item, units) - from the lots; items without lots count at their home location."""
        items = {i.id: i for i in self.items()}
        with_lots = {lot.item_id for lot in self.lots()}
        out = [(lot.location.name if lot.location else "No location", items[lot.item_id], lot.quantity)
               for lot in self.lots()]
        out += [(i.location.name if i.location else "No location", i, i.quantity)
                for i in items.values() if i.id not in with_lots and i.quantity]
        return out

    def expiry_days(self) -> int:
        from .runtime_settings import get_settings

        return get_settings(self.db)["expiry_warning_days"]

    def _ops(self) -> list[RecognitionOperation]:
        if "ops" not in self._cache:
            self._cache["ops"] = list(self.db.scalars(
                select(RecognitionOperation).options(joinedload(RecognitionOperation.user))
                .where(RecognitionOperation.created_at >= self.period.prev.start,
                       RecognitionOperation.created_at < self.period.end)
                .order_by(RecognitionOperation.created_at)).unique())
        return self._cache["ops"]

    def ops(self, prev: bool = False) -> list[RecognitionOperation]:
        p = self.period.prev if prev else self.period
        return [o for o in self._ops() if p.start <= _aware(o.created_at) < p.end]

    # ---- time buckets
    def bucket(self) -> str:
        days = (self.period.end - self.period.start).days
        return "day" if days <= 62 else "week" if days <= 366 else "month"

    def bucket_key(self, dt: datetime) -> datetime:
        d = _aware(dt).replace(hour=0, minute=0, second=0, microsecond=0)
        b = self.bucket()
        if b == "week":
            return d - timedelta(days=d.weekday())
        if b == "month":
            return d.replace(day=1)
        return d

    def buckets(self) -> list[datetime]:
        out, cur = [], self.bucket_key(self.period.start)
        while cur < self.period.end:
            out.append(cur)
            if self.bucket() == "month":
                cur = (cur.replace(day=28) + timedelta(days=4)).replace(day=1)
            else:
                cur += timedelta(days=7 if self.bucket() == "week" else 1)
        return out

    def label(self, d: datetime) -> str:
        return d.strftime("%b %Y") if self.bucket() == "month" else d.strftime("%d %b")


def _user(t) -> str:
    return (t.user.name or t.user.email) if t.user else "System"


def _sale(t: InventoryTransaction) -> tuple[int, float, float]:
    """units, revenue, profit of a stock decrease."""
    units = -t.difference
    price, cost = t.unit_price or 0, t.unit_cost or 0
    return units, units * price, units * (price - cost)


def _kpi(cur, prev=None, calc: list | None = None) -> dict:
    """calc: the numbers the value was computed from, [(label, value, format)], shown in explanations."""
    out = {"value": _r(cur) if cur is not None else None,
           "previous": _r(prev) if prev is not None else None}
    if calc:
        out["calc"] = [{"label": lbl, "value": _r(v), "format": f} for lbl, v, f in calc]
    return out


def _series(ctx: Ctx, rows, value_fn) -> dict:
    acc: dict[datetime, float] = defaultdict(float)
    for r in rows:
        acc[ctx.bucket_key(r.created_at)] += value_fn(r)
    return {"points": [{"label": ctx.label(b), "value": _r(acc.get(b, 0))} for b in ctx.buckets()]}


def _breakdown(counter: dict, limit: int | None = None) -> dict:
    rows = sorted(((k, v) for k, v in counter.items() if v), key=lambda kv: -kv[1])
    if limit:
        rows = rows[:limit]
    return {"rows": [{"name": str(k), "value": _r(v)} for k, v in rows]}


def _table(columns: list[str], rows: list[list], ctx: Ctx) -> dict:
    if not ctx.prices:  # drop money columns
        keep = [i for i, c in enumerate(columns) if c not in MONEY_COLUMNS]
        columns = [columns[i] for i in keep]
        rows = [[r[i] for i in keep] for r in rows]
    return {"columns": columns, "rows": rows}


def _cat_of(ctx: Ctx, item_id: int | None) -> str:
    i = ctx.all_items().get(item_id)
    return i.category.name if i else "Deleted items"


def compute(ctx: Ctx, metric: str) -> dict:  # noqa: C901 - one branch per metric
    if metric in MONEY and not ctx.prices:
        return {"hidden": "Prices are hidden for your account"}
    items = ctx.items
    low = lambda: [i for i in items() if i.min_quantity > 0 and i.quantity < i.min_quantity]  # noqa: E731

    match metric:
        # ---- inventory
        case "items_count":
            return _kpi(len(items()))
        case "units_total":
            return _kpi(sum(i.quantity for i in items()))
        case "stock_value_cost":
            return _kpi(sum(i.quantity * (i.cost_price or 0) for i in items()),
                        calc=[("Items", len(items()), "number"), ("Units", sum(i.quantity for i in items()), "number")])
        case "stock_value_retail":
            return _kpi(sum(i.quantity * (i.sale_price or 0) for i in items()))
        case "potential_profit":
            retail = sum(i.quantity * (i.sale_price or 0) for i in items())
            cost = sum(i.quantity * (i.cost_price or 0) for i in items())
            return _kpi(retail - cost, calc=[("Stock value (sale price)", retail, "money"),
                                             ("Stock value (cost)", cost, "money")])
        case "units_by_category":
            c = Counter()
            for i in items():
                c[i.category.name] += i.quantity
            return _breakdown(c)
        case "units_by_location":
            c = Counter()
            for name, _i, n in ctx.by_location():
                c[name] += n
            return _breakdown(c)
        case "value_by_category":
            c = Counter()
            for i in items():
                c[i.category.name] += i.quantity * (i.cost_price or 0)
            return _breakdown(c)
        case "value_by_location":
            c = Counter()
            for name, i, n in ctx.by_location():
                c[name] += n * (i.cost_price or 0)
            return _breakdown(c)
        case "top_value_table":
            rows = sorted(items(), key=lambda i: -i.quantity * (i.cost_price or 0))[:20]
            return _table(["Item", "Category", "Quantity", "Cost price", "Sale price", "Stock value"],
                          [[i.name, i.category.name, i.quantity, _r(i.cost_price or 0), _r(i.sale_price or 0),
                            _r(i.quantity * (i.cost_price or 0))] for i in rows], ctx)
        case "inventory_table":
            return _table(["Item", "Category", "Location", "Quantity", "Minimum", "Stock value"],
                          [[i.name, i.category.name, i.location.name if i.location else "", i.quantity,
                            i.min_quantity, _r(i.quantity * (i.cost_price or 0))]
                           for i in sorted(items(), key=lambda i: i.name.lower())][:500], ctx)
        # ---- sales
        case "revenue" | "gross_profit" | "units_sold" | "sales_count" | "avg_sale_value" | "margin_pct":
            def parts(prev):
                s = [_sale(t) for t in ctx.sales(prev)]
                return sum(x[0] for x in s), sum(x[1] for x in s), sum(x[2] for x in s), len(s)

            def agg(prev):
                units, rev, prof, n = parts(prev)
                return {"revenue": rev, "gross_profit": prof, "units_sold": units, "sales_count": n,
                        "avg_sale_value": rev / n if n else 0,
                        "margin_pct": prof / rev * 100 if rev else 0}[metric]
            units, rev, prof, n = parts(False)
            calc = {
                "revenue": [("Units sold", units, "number"), ("Sales", n, "number")],
                "gross_profit": [("Revenue", rev, "money"), ("Cost of units sold", rev - prof, "money")],
                "margin_pct": [("Gross profit", prof, "money"), ("Revenue", rev, "money")],
                "avg_sale_value": [("Revenue", rev, "money"), ("Sales", n, "number")],
                "units_sold": [("Sales", n, "number")],
                "sales_count": [("Units sold", units, "number")],
            }[metric]
            if not ctx.prices:
                calc = [c for c in calc if c[2] != "money"]
            return _kpi(agg(False), agg(True), calc)
        case "revenue_series":
            return _series(ctx, ctx.sales(), lambda t: _sale(t)[1])
        case "profit_series":
            return _series(ctx, ctx.sales(), lambda t: _sale(t)[2])
        case "units_sold_series":
            return _series(ctx, ctx.sales(), lambda t: _sale(t)[0])
        case "revenue_by_category":
            c = Counter()
            for t in ctx.sales():
                c[_cat_of(ctx, t.item_id)] += _sale(t)[1]
            return _breakdown(c)
        case "revenue_by_item" | "units_sold_by_item" | "profit_by_item":
            idx = {"units_sold_by_item": 0, "revenue_by_item": 1, "profit_by_item": 2}[metric]
            c = Counter()
            for t in ctx.sales():
                c[t.item_name] += _sale(t)[idx]
            return _breakdown(c, 10)
        case "revenue_by_user":
            c = Counter()
            for t in ctx.sales():
                c[_user(t)] += _sale(t)[1]
            return _breakdown(c)
        case "sales_table":
            rows = []
            for t in reversed(ctx.sales()[-100:]):
                units, rev, prof = _sale(t)
                rows.append([_aware(t.created_at).strftime("%Y-%m-%d %H:%M"), t.item_name, units,
                             _r(t.unit_price or 0), _r(rev), _r(prof), _user(t)])
            return _table(["Date", "Item", "Units", "Unit price", "Revenue", "Profit", "User"], rows, ctx)
        # ---- movements
        case "movements_count":
            return _kpi(len(ctx.txs()), len(ctx.txs(True)))
        case "units_in":
            return _kpi(*(sum(max(t.difference, 0) for t in ctx.txs(p)) for p in (False, True)))
        case "units_out":
            return _kpi(*(sum(max(-t.difference, 0) for t in ctx.txs(p)) for p in (False, True)))
        case "net_change":
            txs = ctx.txs()
            return _kpi(*(sum(t.difference for t in ctx.txs(p)) for p in (False, True)),
                        calc=[("Units added", sum(max(t.difference, 0) for t in txs), "number"),
                              ("Units removed", sum(max(-t.difference, 0) for t in txs), "number")])
        case "net_change_series":
            return _series(ctx, ctx.txs(), lambda t: t.difference)
        case "movements_series":
            return _series(ctx, ctx.txs(), lambda t: 1)
        case "units_in_series":
            return _series(ctx, ctx.txs(), lambda t: max(t.difference, 0))
        case "units_out_series":
            return _series(ctx, ctx.txs(), lambda t: max(-t.difference, 0))
        case "movements_by_type":
            return _breakdown(Counter(MOVEMENT_LABEL.get(t.movement or "adjust", t.movement) for t in ctx.txs()))
        case "units_received":
            return _kpi(*(sum(t.units or 0 for t in ctx.of(RECEIVE, p)) for p in (False, True)))
        case "receive_cost":
            return _kpi(*(sum((t.units or 0) * (t.unit_cost or 0) for t in ctx.of(RECEIVE, p)) for p in (False, True)))
        case "writeoff_units":
            return _kpi(*(sum(t.units or 0 for t in ctx.of(WRITEOFF, p)) for p in (False, True)))
        case "writeoff_value":
            return _kpi(*(sum((t.units or 0) * (t.unit_cost or 0) for t in ctx.of(WRITEOFF, p)) for p in (False, True)),
                        calc=[("Units written off", sum(t.units or 0 for t in ctx.of(WRITEOFF)), "number")])
        case "shrinkage_value":
            def shrink(prev):
                return sum(-t.difference * (t.unit_cost or 0) for t in ctx.txs(prev)
                           if t.movement in (STOCKTAKE, "count") and t.difference < 0)
            return _kpi(shrink(False), shrink(True))
        case "writeoffs_by_reason":
            c = Counter()
            for t in ctx.of(WRITEOFF):
                c[(t.subtype or "other").capitalize()] += t.units or 0
            return _breakdown(c)
        case "expiring_count" | "expiring_value" | "expired_units" | "expiring_table":
            from datetime import date as _date

            today, days = _date.today(), ctx.expiry_days()
            soon = sorted((lot for lot in ctx.lots() if lot.expiry_date and (lot.expiry_date - today).days <= days),
                          key=lambda lot: lot.expiry_date)
            items_by_id = {i.id: i for i in items()}
            if metric == "expiring_count":
                return _kpi(len(soon), calc=[("Warning period (days)", days, "number")])
            if metric == "expiring_value":
                return _kpi(sum(lot.quantity * (items_by_id[lot.item_id].cost_price or 0) for lot in soon))
            if metric == "expired_units":
                return _kpi(sum(lot.quantity for lot in soon if lot.expiry_date < today))
            rows = [[items_by_id[lot.item_id].display_name, lot.location.name if lot.location else "",
                     lot.lot_code or "", lot.expiry_date.isoformat(), (lot.expiry_date - today).days, lot.quantity,
                     _r(lot.quantity * (items_by_id[lot.item_id].cost_price or 0))] for lot in soon]
            return _table(["Item", "Location", "Batch", "Expires", "Days left", "Units", "Stock value"], rows, ctx)
        case "movements_by_user":
            return _breakdown(Counter(_user(t) for t in ctx.txs()))
        case "movements_table":
            rows = [[_aware(t.created_at).strftime("%Y-%m-%d %H:%M"), t.item_name,
                     t.difference if t.movement != "transfer" else t.units or 0, t.new_quantity,
                     MOVEMENT_LABEL.get(t.movement or "adjust", t.movement), _user(t), t.reason]
                    for t in reversed(ctx.txs()[-100:])]
            return _table(["Date", "Item", "Change", "New quantity", "Type", "User", "Reason"], rows, ctx)
        # ---- low stock
        case "low_stock_count":
            return _kpi(len(low()))
        case "out_of_stock_count":
            return _kpi(sum(1 for i in items() if i.quantity == 0))
        case "reorder_units":
            return _kpi(sum(i.min_quantity - i.quantity for i in low()),
                        calc=[("Items below minimum", len(low()), "number")])
        case "reorder_cost":
            return _kpi(sum((i.min_quantity - i.quantity) * (i.cost_price or 0) for i in low()),
                        calc=[("Items below minimum", len(low()), "number"),
                              ("Units to reorder", sum(i.min_quantity - i.quantity for i in low()), "number")])
        case "shortfall_by_category":
            c = Counter()
            for i in low():
                c[i.category.name] += i.min_quantity - i.quantity
            return _breakdown(c)
        case "low_stock_table":
            rows = [[i.name, i.category.name, i.location.name if i.location else "", i.quantity,
                     i.min_quantity, i.min_quantity - i.quantity,
                     _r((i.min_quantity - i.quantity) * (i.cost_price or 0))]
                    for i in sorted(low(), key=lambda i: i.quantity - i.min_quantity)]
            return _table(["Item", "Category", "Location", "Quantity", "Minimum", "Shortfall",
                           "Reorder cost"], rows, ctx)
        # ---- AI recognition
        case "recognitions_count":
            return _kpi(len(ctx.ops()), len(ctx.ops(True)))
        case "confirm_rate":
            def rate(prev):
                done = [o for o in ctx.ops(prev) if o.status in (CONFIRMED, "REJECTED")]
                return sum(o.status == CONFIRMED for o in done) / len(done) * 100 if done else 0
            now = ctx.ops()
            ok, rej = sum(o.status == CONFIRMED for o in now), sum(o.status == "REJECTED" for o in now)
            return _kpi(rate(False), rate(True), [("Confirmed", ok, "number"), ("Rejected", rej, "number")])
        case "failed_count":
            return _kpi(*(sum(o.status == FAILED for o in ctx.ops(p)) for p in (False, True)))
        case "avg_objects":
            def avg(prev):
                ops = [o for o in ctx.ops(prev) if o.status != FAILED]
                n = sum(sum(1 for d in o.detections if not d.removed) for o in ops)
                return n / len(ops) if ops else 0
            ops = [o for o in ctx.ops() if o.status != FAILED]
            objs = sum(sum(1 for d in o.detections if not d.removed) for o in ops)
            return _kpi(avg(False), avg(True), [("Objects kept", objs, "number"), ("Photos processed", len(ops), "number")])
        case "recognitions_series":
            return _series(ctx, ctx.ops(), lambda o: 1)
        case "recognitions_by_status":
            names = {"CONFIRMED": "Confirmed", "PENDING_REVIEW": "Waiting for review",
                     "REJECTED": "Rejected", "FAILED": "Failed", "PROCESSING": "Processing"}
            return _breakdown(Counter(names.get(o.status, o.status) for o in ctx.ops()))
        case "recognitions_by_source":
            names = {"upload": "Upload", "camera": "Camera", "monitor": "Monitoring"}
            return _breakdown(Counter(names.get(o.source, o.source) for o in ctx.ops()))
        case "recognitions_by_user":
            return _breakdown(Counter(_user(o) for o in ctx.ops()))
        case "detected_classes":
            c = Counter()
            for o in ctx.ops():
                for d in o.detections:
                    if not d.removed:
                        c["Unknown" if d.low_confidence else d.class_name] += d.quantity
            return _breakdown(c, 10)
        case "recognition_table":
            names = {"CONFIRMED": "Confirmed", "PENDING_REVIEW": "Waiting for review",
                     "REJECTED": "Rejected", "FAILED": "Failed", "PROCESSING": "Processing"}
            rows = [[f"#{o.id}", _aware(o.created_at).strftime("%Y-%m-%d %H:%M"),
                     names.get(o.status, o.status), o.source,
                     sum(1 for d in o.detections if not d.removed), _user(o)]
                    for o in reversed(ctx.ops()[-100:])]
            return _table(["Operation", "Date", "Status", "Source", "Objects", "User"], rows, ctx)
        # ---- team
        case "active_users":
            def n(prev):
                return len({t.user_id for t in ctx.txs(prev) if t.user_id}
                           | {o.user_id for o in ctx.ops(prev) if o.user_id})
            return _kpi(n(False), n(True))
        case "activity_table":
            acc: dict[str, dict] = defaultdict(lambda: {"changes": 0, "sold": 0, "revenue": 0.0,
                                                        "ops": 0, "last": None})
            for t in ctx.txs():
                a = acc[_user(t)]
                a["changes"] += 1
                if t.difference < 0:
                    a["sold"] += -t.difference
                    a["revenue"] += _sale(t)[1]
                a["last"] = max(filter(None, [a["last"], _aware(t.created_at)]))
            for o in ctx.ops():
                a = acc[_user(o)]
                a["ops"] += 1
                a["last"] = max(filter(None, [a["last"], _aware(o.created_at)]))
            rows = [[u, a["changes"], a["sold"], _r(a["revenue"]), a["ops"],
                     a["last"].strftime("%Y-%m-%d %H:%M") if a["last"] else ""]
                    for u, a in sorted(acc.items(), key=lambda kv: -kv[1]["changes"])]
            return _table(["User", "Stock changes", "Units sold", "Revenue", "Recognitions",
                           "Last active"], rows, ctx)
    raise ValueError(f"Unknown metric: {metric}")


def report_data(ctx: Ctx, config: dict) -> dict:
    widgets = {}
    for w in config.get("widgets", []):
        try:
            widgets[w["id"]] = compute(ctx, w["metric"])
        except ValueError as e:
            widgets[w["id"]] = {"error": str(e)}
    return {
        "period": {"start": ctx.period.start.isoformat(), "end": ctx.period.end.isoformat(),
                   "previous_start": ctx.period.prev.start.isoformat(), "bucket": ctx.bucket()},
        "widgets": widgets,
    }


def export_sheets(ctx: Ctx, config: dict) -> dict[str, list[dict]]:
    """Report data as tables, one per widget (for CSV / Excel)."""
    sheets: dict[str, list[dict]] = {}
    for n, w in enumerate(config.get("widgets", []), 1):
        title = w.get("title") or METRICS[w["metric"]][0]
        d = compute(ctx, w["metric"])
        if "hidden" in d:
            continue
        if "points" in d:
            rows = [{"Period": p["label"], title: p["value"]} for p in d["points"]]
        elif "rows" in d and "columns" not in d:
            rows = [{"Name": r["name"], title: r["value"]} for r in d["rows"]]
        elif "columns" in d:
            rows = [dict(zip(d["columns"], r)) for r in d["rows"]]
        else:
            rows = [{"Metric": title, "Value": d["value"], "Previous period": d.get("previous")}]
        sheets[f"{n}. {title}"[:31]] = rows or [{title: "No data"}]
    return sheets
