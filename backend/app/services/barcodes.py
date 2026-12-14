"""Finding an item by a scanned code.

The same product code can arrive in different spellings: a UPC-A code (12 digits) is often read as
EAN-13 with a leading 0, and small packages carry the compressed UPC-E (8 digits) form of a UPC-A code.
All spellings of one code find the same item, whichever spelling was saved. SKUs: case-insensitive.
"""

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..models import InventoryItem


def upc_e_to_a(code: str) -> str | None:
    """Expands an 8-digit UPC-E code (number system 0/1) to its 12-digit UPC-A form."""
    if len(code) != 8 or not code.isdigit() or code[0] not in "01":
        return None
    ns, d, check = code[0], code[1:7], code[7]
    last = d[5]
    if last in "012":
        body = d[0:2] + last + "0000" + d[2:5]
    elif last == "3":
        body = d[0:3] + "00000" + d[3:5]
    elif last == "4":
        body = d[0:4] + "00000" + d[4]
    else:
        body = d[0:5] + "0000" + last
    return ns + body + check


def spellings(code: str) -> list[str]:
    """Every equivalent spelling of a product code (the code itself first)."""
    code = code.strip()
    out = [code]
    if code.isdigit():
        if len(code) == 8 and (a := upc_e_to_a(code)):
            out += [a, "0" + a]
        if len(code) == 12:
            out.append("0" + code)
        if len(code) == 13 and code.startswith("0"):
            out.append(code[1:])
    return list(dict.fromkeys(out))


def find_item(db: Session, code: str) -> InventoryItem | None:
    """The item whose barcode is any spelling of the code - or whose SKU is the code."""
    item = db.scalar(
        select(InventoryItem).where(InventoryItem.barcode.in_(spellings(code))).order_by(InventoryItem.id)
    )
    if item is None and code.strip():
        item = db.scalar(select(InventoryItem).where(func.lower(InventoryItem.sku) == code.strip().lower()))
    return item
