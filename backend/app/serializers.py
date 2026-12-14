from .models import Category, InventoryItem, InventoryTransaction, RecognitionOperation, User
from .permissions import effective
from .schemas import DetectionOut, ItemOut, MeOut, OperationOut, TransactionOut, UserOut

UNKNOWN_LABEL = "Unknown"  # low-confidence detections are never given an invented label


def _user_fields(u: User) -> dict:
    return dict(id=u.id, email=u.email, name=u.name, role=u.role, is_active=u.is_active,
                avatar_url=f"/media/{u.avatar_path}" if u.avatar_path else None,
                created_at=u.created_at, organization_id=u.organization_id,
                organization_name=u.organization.name if u.organization else None,
                role_id=u.role_id, role_name=u.access_role.name if u.access_role else None,
                permission_overrides=u.permission_overrides or {})


def user_out(u: User) -> UserOut:
    return UserOut(**_user_fields(u))


def me_out(u: User) -> MeOut:
    """The signed-in user, with the effective level of every tab and view."""
    from sqlalchemy.orm import object_session

    from .security import two_factor_required

    db = object_session(u)
    return MeOut(**_user_fields(u), permissions=effective(u), totp_enabled=bool(u.totp_enabled),
                 mfa_setup_required=two_factor_required(db, u) if db else False)


def item_out(i: InventoryItem, prices: bool = False, variants: int = 0) -> ItemOut:
    """prices=False hides cost/sale prices (users without the 'Prices' permission)."""
    return ItemOut(
        id=i.id, name=i.name, description=i.description, category_id=i.category_id,
        category_name=i.category.name, location_id=i.location_id,
        location_name=i.location.name if i.location else None,
        quantity=i.quantity, min_quantity=i.min_quantity,
        low_stock=i.min_quantity > 0 and i.quantity < i.min_quantity,
        cost_price=(i.cost_price or 0) if prices else None,
        sale_price=(i.sale_price or 0) if prices else None,
        barcode=i.barcode, sku=i.sku, unit=i.unit or "pcs", pack_size=i.pack_size,
        variant_of_id=i.variant_of_id, variant_of_name=i.variant_of.name if i.variant_of else None,
        variant_label=i.variant_label, display_name=i.display_name, variants=variants,
        image_url=f"/media/{i.image_path}" if i.image_path else None,
        created_at=i.created_at, updated_at=i.updated_at)


def tx_out(c: InventoryTransaction, prices: bool = False) -> TransactionOut:
    return TransactionOut(
        id=c.id, item_id=c.item_id, item_name=c.item_name, old_quantity=c.old_quantity,
        new_quantity=c.new_quantity, difference=c.difference, op_type=c.op_type,
        reason=c.reason, operation_id=c.operation_id,
        user_name=(c.user.name or c.user.email) if c.user else None,
        unit_price=c.unit_price if prices else None, movement=c.movement or "adjust", subtype=c.subtype,
        units=c.units, location_name=c.location.name if c.location else None,
        to_location_name=c.to_location.name if c.to_location else None,
        lot_code=c.lot_code, expiry_date=c.expiry_date, reference=c.reference, created_at=c.created_at)


def op_out(op: RecognitionOperation, cats: dict[int, Category]) -> OperationOut:
    counts: dict[str, int] = {}
    for d in op.detections:
        if d.removed:
            continue
        if d.category_id in cats:
            name = cats[d.category_id].name
        else:
            name = UNKNOWN_LABEL if d.low_confidence else f"? {d.class_name}"
        counts[name] = counts.get(name, 0) + d.quantity
    return OperationOut(
        id=op.id, status=op.status, source=op.source, error=op.error,
        model_version=op.model_version, confidence_threshold=op.confidence_threshold,
        user_name=(op.user.name or op.user.email) if op.user else None, created_at=op.created_at,
        focus=(op.options or {}).get("focus", "all"), known_only=(op.options or {}).get("known_only", True),
        ignored=(op.options or {}).get("ignored", 0),
        detections=[DetectionOut.model_validate(d) for d in op.detections],
        counts=counts, image_url=f"/media/{op.image_path}")
