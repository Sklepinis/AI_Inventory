from datetime import datetime
from typing import Literal

Unit = Literal["pcs", "box", "pack", "pair", "set", "kg", "g", "l", "ml", "m"]

from pydantic import BaseModel, ConfigDict, EmailStr, Field


class ORM(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class UserOut(ORM):
    id: int
    email: str
    name: str
    role: str  # owner | admin | user
    is_active: bool
    avatar_url: str | None = None
    created_at: datetime
    organization_id: int | None = None
    organization_name: str | None = None
    role_id: int | None = None
    role_name: str | None = None
    permission_overrides: dict[str, int] = {}


class MeOut(UserOut):
    permissions: dict[str, int]  # effective level per tab/view: 0 hidden, 1 view, 2 edit


class LoginIn(BaseModel):
    email: str
    password: str


class TokenOut(BaseModel):
    access_token: str
    user: MeOut


class ProfileUpdate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    email: EmailStr


class PasswordChange(BaseModel):
    current_password: str
    new_password: str = Field(min_length=8, max_length=128)


class UserCreate(BaseModel):
    email: EmailStr
    name: str = Field(min_length=1, max_length=120)
    password: str = Field(min_length=8, max_length=128)
    role: Literal["admin", "user"] = "user"
    role_id: int | None = None  # access role (for users)
    permission_overrides: dict[str, int] = {}


class UserAdminUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    email: EmailStr | None = None
    role: Literal["admin", "user"] | None = None
    is_active: bool | None = None
    password: str | None = Field(default=None, min_length=8, max_length=128)
    role_id: int | None = None
    permission_overrides: dict[str, int] | None = None


class RoleIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    description: str = Field(default="", max_length=300)
    permissions: dict[str, int] = {}


class RoleOut(ORM):
    id: int
    name: str
    description: str
    permissions: dict[str, int]
    users: int = 0


class OrganizationCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    admin_name: str = Field(min_length=1, max_length=120)
    admin_email: EmailStr
    admin_password: str = Field(min_length=8, max_length=128)


class OrganizationUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    is_active: bool | None = None


class OrganizationOut(BaseModel):
    id: int
    name: str
    is_active: bool
    created_at: datetime
    users: int = 0
    admins: list[str] = []
    items: int = 0


class LocationIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: str = ""


class LocationOut(ORM):
    id: int
    name: str
    description: str


class CategoryIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: str = ""
    # model class name(s) this category matches, comma-separated, case-insensitive (e.g. "cup, mug")
    model_class: str | None = Field(default=None, max_length=300)
    default_location_id: int | None = None


class CategoryOut(ORM):
    id: int
    name: str
    description: str
    model_class: str | None
    default_location_id: int | None


class ItemIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    description: str = ""
    category_id: int
    location_id: int | None = None
    quantity: int = Field(ge=0, default=0)
    min_quantity: int = Field(ge=0, default=0)
    cost_price: float = Field(ge=0, le=10_000_000, default=0)
    sale_price: float = Field(ge=0, le=10_000_000, default=0)
    barcode: str | None = Field(default=None, max_length=64)
    sku: str | None = Field(default=None, max_length=64)
    unit: Unit = "pcs"
    pack_size: int | None = Field(default=None, ge=1, le=100_000)
    variant_of_id: int | None = None
    variant_label: str | None = Field(default=None, max_length=120)


class ItemUpdate(BaseModel):
    """PUT/PATCH: only the fields being changed are sent. Nullable fields are sent explicitly."""
    name: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = None
    category_id: int | None = None
    location_id: int | None = None
    quantity: int | None = Field(default=None, ge=0)
    min_quantity: int | None = Field(default=None, ge=0)
    cost_price: float | None = Field(default=None, ge=0, le=10_000_000)
    sale_price: float | None = Field(default=None, ge=0, le=10_000_000)
    barcode: str | None = Field(default=None, max_length=64)
    sku: str | None = Field(default=None, max_length=64)
    unit: Unit | None = None
    pack_size: int | None = Field(default=None, ge=1, le=100_000)
    variant_of_id: int | None = None
    variant_label: str | None = Field(default=None, max_length=120)
    reason: str = "Manual edit"


class AdjustIn(BaseModel):
    """Quick change after scanning: add/remove units, or set the quantity."""
    delta: int | None = Field(default=None, ge=-100_000, le=100_000)
    set_to: int | None = Field(default=None, ge=0, le=10_000_000)
    reason: str = Field(default="Barcode scan", max_length=300)


class ItemOut(BaseModel):
    id: int
    name: str
    description: str
    category_id: int
    category_name: str
    location_id: int | None
    location_name: str | None
    quantity: int
    min_quantity: int
    low_stock: bool
    cost_price: float | None = None  # None when the user may not see prices
    sale_price: float | None = None
    barcode: str | None = None
    sku: str | None = None
    unit: str = "pcs"
    pack_size: int | None = None
    variant_of_id: int | None = None
    variant_of_name: str | None = None
    variant_label: str | None = None
    display_name: str = ""
    variants: int = 0  # how many variants this item has
    image_url: str | None
    created_at: datetime
    updated_at: datetime


class ItemPage(BaseModel):
    items: list[ItemOut]
    total: int
    page: int
    page_size: int


class TransactionOut(BaseModel):
    id: int
    item_id: int | None
    item_name: str
    old_quantity: int
    new_quantity: int
    difference: int
    op_type: str
    reason: str
    operation_id: int | None
    user_name: str | None = None
    unit_price: float | None = None  # sale price at the time (hidden without price permission)
    created_at: datetime


class DetectionOut(ORM):
    id: int
    class_name: str
    category_id: int | None
    confidence: float
    bbox: list[float]
    quantity: int
    low_confidence: bool  # below the confidence threshold -> shown as UNKNOWN
    removed: bool


class OperationOut(BaseModel):
    id: int
    status: str
    source: str
    error: str | None
    model_version: str | None
    confidence_threshold: float | None
    user_name: str | None = None
    created_at: datetime
    focus: str = "all"
    known_only: bool = True
    ignored: int = 0
    detections: list[DetectionOut] = []
    counts: dict[str, int] = {}  # category name -> quantity
    image_url: str | None = None


class Correction(BaseModel):
    detection_id: int
    category_id: int | None = None
    new_category_name: str | None = Field(default=None, min_length=1, max_length=120)  # rename / new category
    quantity: int | None = Field(default=None, ge=1, le=9999)
    removed: bool = False


class RetryIn(BaseModel):
    focus: Literal["all", "single"] | None = None
    known_only: bool | None = None


class ConfirmIn(BaseModel):
    corrections: list[Correction] = []
    mode: Literal["set", "add"] = "set"
    zero_missing: bool = False


class ConfirmOut(BaseModel):
    operation: OperationOut
    low_stock: list[ItemOut]


class SettingsIO(BaseModel):
    confidence_threshold: float = Field(ge=0.05, le=0.99)
    max_image_px: int = Field(ge=320, le=4608)
    model_weights: str = Field(min_length=1)
    known_only: bool = True  # only count objects that belong to one of your categories
    min_area_pct: float = Field(default=1.0, ge=0, le=50)  # ignore objects smaller than this % of the image


class ModelInfo(BaseModel):
    weights: str
    is_custom: bool
    loaded: bool
    error: str | None


class SettingsOut(SettingsIO):
    model: ModelInfo


class MonitoringConfigIn(BaseModel):
    interval_minutes: int = Field(ge=1, le=60)


class MonitoringOut(BaseModel):
    enabled: bool
    interval_minutes: int
    started_at: datetime | None
    last_capture_at: datetime | None
    recent_operations: list[OperationOut] = []


class SampleOut(BaseModel):
    id: int
    category_id: int
    image_url: str
    bbox: list[float]
    width: int
    height: int
    created_at: datetime


class AuditOut(BaseModel):
    id: int
    organization_id: int | None
    organization_name: str | None = None
    user_name: str
    action: str
    entity_type: str
    entity_id: int | None
    summary: str
    changes: dict | None
    ip: str | None
    created_at: datetime


class AuditPage(BaseModel):
    items: list[AuditOut]
    total: int
    page: int
    page_size: int
