from datetime import UTC, date, datetime

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    LargeBinary,
    Numeric,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .db import Base

# RecognitionOperation statuses
PROCESSING, PENDING_REVIEW, CONFIRMED, REJECTED, FAILED = (
    "PROCESSING",
    "PENDING_REVIEW",
    "CONFIRMED",
    "REJECTED",
    "FAILED",
)


# Account types: the platform owner sits above all organizations; an admin manages one
# organization; a user's access is set by their access role (+ personal overrides).
OWNER, ADMIN, USER = "owner", "admin", "user"


def now():
    return datetime.now(UTC)


class Organization(Base):
    __tablename__ = "organizations"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(120), unique=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    # recognition settings of this organization (confidence threshold, filters ...)
    settings: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class TenantMixin:
    """Rows that belong to one organization. Queries are filtered automatically (see tenancy.py)."""

    organization_id: Mapped[int] = mapped_column(ForeignKey("organizations.id"), index=True)


class Role(TenantMixin, Base):
    """Access role: a permission level (0 hidden, 1 view, 2 edit) for every tab and view."""

    __tablename__ = "roles"
    __table_args__ = (UniqueConstraint("organization_id", "name", name="uq_roles_org_name"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(80))
    description: Mapped[str] = mapped_column(String(300), default="")
    permissions: Mapped[dict] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class User(Base):
    __tablename__ = "users"
    id: Mapped[int] = mapped_column(primary_key=True)
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True)
    name: Mapped[str] = mapped_column(String(120), default="")
    password_hash: Mapped[str] = mapped_column(String(255))
    role: Mapped[str] = mapped_column(String(10), default=USER)  # owner | admin | user
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    avatar_path: Mapped[str | None] = mapped_column(String(500), nullable=True)
    # the owner's organization is the one they are currently working in (they can switch)
    organization_id: Mapped[int | None] = mapped_column(
        ForeignKey("organizations.id"), nullable=True, index=True
    )
    organization: Mapped[Organization | None] = relationship()
    role_id: Mapped[int | None] = mapped_column(ForeignKey("roles.id", ondelete="SET NULL"), nullable=True)
    access_role: Mapped[Role | None] = relationship()
    # personal exceptions to the access role: {"inventory.prices": 0, ...}
    permission_overrides: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    # bumped on password change/reset: older sign-in tokens stop working
    token_version: Mapped[int] = mapped_column(Integer, default=0)
    # two-factor sign-in (authenticator app, TOTP); recovery codes are stored hashed
    totp_secret: Mapped[str | None] = mapped_column(String(64), nullable=True)
    totp_enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    recovery_codes: Mapped[list | None] = mapped_column(JSON, nullable=True)
    # e-mail notifications, e.g. {"low_stock": "immediate", "expiring": "daily", "pending_review": "off"}
    notify: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class StorageLocation(TenantMixin, Base):
    __tablename__ = "storage_locations"
    __table_args__ = (UniqueConstraint("organization_id", "name", name="uq_locations_org_name"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(120))
    description: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class Category(TenantMixin, Base):
    __tablename__ = "categories"
    __table_args__ = (UniqueConstraint("organization_id", "name", name="uq_categories_org_name"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(120))
    description: Mapped[str] = mapped_column(Text, default="")
    # YOLO class name (class -> category mapping)
    model_class: Mapped[str | None] = mapped_column(String(300), index=True, nullable=True)
    default_location_id: Mapped[int | None] = mapped_column(ForeignKey("storage_locations.id"), nullable=True)
    default_location: Mapped[StorageLocation | None] = relationship()
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


UNITS = ("pcs", "box", "pack", "pair", "set", "kg", "g", "l", "ml", "m")


class InventoryItem(TenantMixin, Base):
    """A stock row. A variant (e.g. "Red / L") is its own row with its own quantity, prices and
    barcode, linked to its base item with variant_of_id."""

    __tablename__ = "inventory_items"
    __table_args__ = (
        CheckConstraint("quantity >= 0", name="ck_items_quantity_nonneg"),
        CheckConstraint("min_quantity >= 0", name="ck_items_min_nonneg"),
        UniqueConstraint("organization_id", "barcode", name="uq_items_org_barcode"),
    )
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(200), index=True)
    description: Mapped[str] = mapped_column(Text, default="")
    category_id: Mapped[int] = mapped_column(ForeignKey("categories.id"), index=True)
    location_id: Mapped[int | None] = mapped_column(
        ForeignKey("storage_locations.id"), nullable=True, index=True
    )
    quantity: Mapped[int] = mapped_column(Integer, default=0)
    min_quantity: Mapped[int] = mapped_column(Integer, default=0)
    # price of one unit: what it costs you / what it sells for
    cost_price: Mapped[float] = mapped_column(Numeric(12, 2, asdecimal=False), default=0)
    sale_price: Mapped[float] = mapped_column(Numeric(12, 2, asdecimal=False), default=0)
    image_path: Mapped[str | None] = mapped_column(String(500), nullable=True)
    barcode: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)  # EAN/UPC/QR text
    sku: Mapped[str | None] = mapped_column(String(64), nullable=True)
    unit: Mapped[str] = mapped_column(String(8), default="pcs")  # what one quantity step is
    pack_size: Mapped[int | None] = mapped_column(Integer, nullable=True)  # units in one box/pack
    variant_of_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_items.id", ondelete="SET NULL"), nullable=True, index=True
    )
    variant_label: Mapped[str | None] = mapped_column(String(120), nullable=True)  # e.g. "Red / L"
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)
    category: Mapped[Category] = relationship()
    location: Mapped[StorageLocation | None] = relationship()
    variant_of: Mapped["InventoryItem | None"] = relationship(remote_side="InventoryItem.id")

    @property
    def display_name(self) -> str:
        return f"{self.name} – {self.variant_label}" if self.variant_label else self.name


class RecognitionOperation(TenantMixin, Base):
    __tablename__ = "recognition_operations"
    id: Mapped[int] = mapped_column(primary_key=True)
    status: Mapped[str] = mapped_column(String(20), default=PROCESSING, index=True)
    source: Mapped[str] = mapped_column(String(20), default="upload")  # upload | camera | monitor
    image_path: Mapped[str] = mapped_column(String(500))
    error: Mapped[str | None] = mapped_column(String(500), nullable=True)
    model_version: Mapped[str | None] = mapped_column(String(200), nullable=True)
    confidence_threshold: Mapped[float | None] = mapped_column(Float, nullable=True)
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    user: Mapped[User | None] = relationship()
    # options: {"focus": "all"|"single", "known_only": bool, "min_area_pct": float, "ignored": int}
    options: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)
    detections: Mapped[list["DetectionResult"]] = relationship(
        cascade="all, delete-orphan", order_by="DetectionResult.id"
    )


class DetectionResult(Base):
    __tablename__ = "detection_results"
    id: Mapped[int] = mapped_column(primary_key=True)
    operation_id: Mapped[int] = mapped_column(
        ForeignKey("recognition_operations.id", ondelete="CASCADE"), index=True
    )
    class_name: Mapped[str] = mapped_column(String(120))
    category_id: Mapped[int | None] = mapped_column(ForeignKey("categories.id"), nullable=True)
    confidence: Mapped[float] = mapped_column(Float)
    bbox: Mapped[list] = mapped_column(JSON)  # [x1, y1, x2, y2] pikseliais
    quantity: Mapped[int] = mapped_column(Integer, default=1)  # contribution to the quantity
    low_confidence: Mapped[bool] = mapped_column(Boolean, default=False)
    removed: Mapped[bool] = mapped_column(Boolean, default=False)


# movement types of a stock change
RECEIVE, SALE, TRANSFER, WRITEOFF, STOCKTAKE, ADJUST, COUNT = (
    "receive",
    "sale",
    "transfer",
    "writeoff",
    "stocktake",
    "adjust",
    "count",
)
MOVEMENTS = (RECEIVE, SALE, TRANSFER, WRITEOFF, STOCKTAKE, ADJUST, COUNT)
WRITEOFF_REASONS = ("damaged", "expired", "lost", "other")


class StockLot(TenantMixin, Base):
    """Units of an item at one storage location, optionally of one batch with an expiry date.
    An item's quantity is the sum of its lots; stock leaves the earliest-expiring lot first (FEFO)."""

    __tablename__ = "stock_lots"
    __table_args__ = (CheckConstraint("quantity >= 0", name="ck_lots_quantity_nonneg"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    item_id: Mapped[int] = mapped_column(ForeignKey("inventory_items.id", ondelete="CASCADE"), index=True)
    location_id: Mapped[int | None] = mapped_column(
        ForeignKey("storage_locations.id"), nullable=True, index=True
    )
    lot_code: Mapped[str | None] = mapped_column(String(64), nullable=True)
    expiry_date: Mapped[date | None] = mapped_column(Date, nullable=True, index=True)
    quantity: Mapped[int] = mapped_column(Integer, default=0)
    received_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    item: Mapped["InventoryItem"] = relationship()
    location: Mapped[StorageLocation | None] = relationship()


class InventoryTransaction(TenantMixin, Base):
    """Quantity change history. Not editable via the API; kept as an archive after an item is deleted.
    Only 'sale' movements are revenue, valued at the prices of that moment (unit_price/unit_cost);
    write-offs and stock-take losses are valued at cost."""

    __tablename__ = "inventory_transactions"
    id: Mapped[int] = mapped_column(primary_key=True)
    item_id: Mapped[int | None] = mapped_column(ForeignKey("inventory_items.id"), nullable=True, index=True)
    item_name: Mapped[str] = mapped_column(String(200))  # copy: survives deletion of the item
    old_quantity: Mapped[int] = mapped_column(Integer)
    new_quantity: Mapped[int] = mapped_column(Integer)
    reason: Mapped[str] = mapped_column(String(300))
    op_type: Mapped[str] = mapped_column(String(20), index=True)  # recognition | manual
    operation_id: Mapped[int | None] = mapped_column(ForeignKey("recognition_operations.id"), nullable=True)
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    user: Mapped[User | None] = relationship()
    unit_price: Mapped[float | None] = mapped_column(Numeric(12, 2, asdecimal=False), nullable=True)
    unit_cost: Mapped[float | None] = mapped_column(Numeric(12, 2, asdecimal=False), nullable=True)
    movement: Mapped[str] = mapped_column(String(20), default=ADJUST, index=True)  # see MOVEMENTS
    subtype: Mapped[str | None] = mapped_column(String(20), nullable=True)  # write-off reason
    units: Mapped[int | None] = mapped_column(
        Integer, nullable=True
    )  # units moved (transfers: total unchanged)
    location_id: Mapped[int | None] = mapped_column(ForeignKey("storage_locations.id"), nullable=True)
    to_location_id: Mapped[int | None] = mapped_column(ForeignKey("storage_locations.id"), nullable=True)
    lot_code: Mapped[str | None] = mapped_column(String(64), nullable=True)
    expiry_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    reference: Mapped[str | None] = mapped_column(String(120), nullable=True)  # supplier / document no.
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)
    location: Mapped[StorageLocation | None] = relationship(foreign_keys=[location_id])
    to_location: Mapped[StorageLocation | None] = relationship(foreign_keys=[to_location_id])

    @property
    def difference(self) -> int:
        return self.new_quantity - self.old_quantity


class MonitoringConfiguration(TenantMixin, Base):
    """One row per organization. Capturing is done by the browser while the app is open."""

    __tablename__ = "monitoring_configuration"
    id: Mapped[int] = mapped_column(primary_key=True)
    enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    interval_minutes: Mapped[int] = mapped_column(Integer, default=5)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_capture_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    __table_args__ = (CheckConstraint("interval_minutes BETWEEN 1 AND 60", name="ck_interval"),)


class StockTake(TenantMixin, Base):
    """Counting a location (or everything): expected vs counted, applied as 'stocktake' movements."""

    __tablename__ = "stock_takes"
    id: Mapped[int] = mapped_column(primary_key=True)
    location_id: Mapped[int | None] = mapped_column(ForeignKey("storage_locations.id"), nullable=True)
    status: Mapped[str] = mapped_column(String(12), default="open")  # open | applied | cancelled
    note: Mapped[str] = mapped_column(String(300), default="")
    created_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    applied_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    location: Mapped[StorageLocation | None] = relationship()
    lines: Mapped[list["StockTakeLine"]] = relationship(
        cascade="all, delete-orphan", order_by="StockTakeLine.id"
    )


class StockTakeLine(Base):
    __tablename__ = "stock_take_lines"
    id: Mapped[int] = mapped_column(primary_key=True)
    stocktake_id: Mapped[int] = mapped_column(ForeignKey("stock_takes.id", ondelete="CASCADE"), index=True)
    item_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_items.id", ondelete="SET NULL"), nullable=True
    )
    item_name: Mapped[str] = mapped_column(String(330))
    expected: Mapped[int] = mapped_column(Integer, default=0)
    counted: Mapped[int | None] = mapped_column(Integer, nullable=True)
    unit_cost: Mapped[float] = mapped_column(Numeric(12, 2, asdecimal=False), default=0)
    item: Mapped["InventoryItem | None"] = relationship()


class TrainingSample(TenantMixin, Base):
    """'Teach a new item': a photo with a box drawn around one example of a category."""

    __tablename__ = "training_samples"
    id: Mapped[int] = mapped_column(primary_key=True)
    category_id: Mapped[int] = mapped_column(ForeignKey("categories.id", ondelete="CASCADE"), index=True)
    image_path: Mapped[str] = mapped_column(String(500))
    bbox: Mapped[list] = mapped_column(JSON)  # [x1, y1, x2, y2] as fractions of the image (0..1)
    width: Mapped[int] = mapped_column(Integer)
    height: Mapped[int] = mapped_column(Integer)
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)
    category: Mapped[Category] = relationship()


class EmailMessage(Base):
    """Every e-mail the app sends (or keeps, when no mail server is configured)."""

    __tablename__ = "email_messages"
    id: Mapped[int] = mapped_column(primary_key=True)
    organization_id: Mapped[int | None] = mapped_column(
        ForeignKey("organizations.id"), nullable=True, index=True
    )
    to: Mapped[str] = mapped_column(String(255))
    subject: Mapped[str] = mapped_column(String(300))
    body: Mapped[str] = mapped_column(Text)
    kind: Mapped[str] = mapped_column(String(30), default="")  # password_reset, low_stock, digest, report ...
    attachment_name: Mapped[str | None] = mapped_column(String(200), nullable=True)
    attachment: Mapped[bytes | None] = mapped_column(LargeBinary, nullable=True)
    status: Mapped[str] = mapped_column(String(12), default="queued", index=True)  # queued|sent|failed|stored
    error: Mapped[str | None] = mapped_column(String(500), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)
    sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class PasswordReset(Base):
    """A one-time password reset link (only a hash of the token is stored)."""

    __tablename__ = "password_resets"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class ReportSchedule(TenantMixin, Base):
    """'E-mail me this report every Monday': sent to its creator, with the export attached."""

    __tablename__ = "report_schedules"
    id: Mapped[int] = mapped_column(primary_key=True)
    report_key: Mapped[str] = mapped_column(String(40))
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    frequency: Mapped[str] = mapped_column(String(10), default="weekly")  # daily | weekly | monthly
    weekday: Mapped[int] = mapped_column(Integer, default=0)  # 0 = Monday (weekly)
    day_of_month: Mapped[int] = mapped_column(Integer, default=1)  # 1-28 (monthly)
    hour: Mapped[int] = mapped_column(Integer, default=7)  # UTC
    format: Mapped[str] = mapped_column(String(5), default="xlsx")
    days: Mapped[int] = mapped_column(Integer, default=7)  # period covered by the report
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    last_sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    user: Mapped[User] = relationship()


class AuditLog(Base):
    """Who did what, when. organization_id is empty for platform-level actions (owner)."""

    __tablename__ = "audit_logs"
    id: Mapped[int] = mapped_column(primary_key=True)
    organization_id: Mapped[int | None] = mapped_column(
        ForeignKey("organizations.id"), nullable=True, index=True
    )
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    user_name: Mapped[str] = mapped_column(String(255), default="")  # copy: survives user changes
    action: Mapped[str] = mapped_column(String(40), index=True)  # e.g. item.update, user.login
    entity_type: Mapped[str] = mapped_column(String(40), default="")
    entity_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    summary: Mapped[str] = mapped_column(String(300), default="")
    changes: Mapped[dict | None] = mapped_column(JSON, nullable=True)  # {field: [before, after]}
    ip: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)


class Report(TenantMixin, Base):
    """One of the six reports of an organization; config = {"widgets": [...], "days": 30, ...}."""

    __tablename__ = "reports"
    __table_args__ = (UniqueConstraint("organization_id", "key", name="uq_reports_org_key"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    key: Mapped[str] = mapped_column(String(40))
    name: Mapped[str] = mapped_column(String(120))
    description: Mapped[str] = mapped_column(String(300), default="")
    config: Mapped[dict] = mapped_column(JSON, default=dict)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)


class AppSetting(Base):
    """Platform-wide settings (the AI model file, shared by all organizations)."""

    __tablename__ = "app_settings"
    key: Mapped[str] = mapped_column(String(60), primary_key=True)
    value: Mapped[str] = mapped_column(String(300))
