import math
from pathlib import Path

import cv2
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import settings
from ..models import (
    FAILED,
    PENDING_REVIEW,
    PROCESSING,
    REJECTED,
    Category,
    DetectionResult,
    RecognitionOperation,
)
from .image_service import ImageService
from .inventory_service import InventoryService
from .object_detector import ObjectDetector
from .runtime_settings import get_settings

DETECT_FLOOR = 0.25  # detections below this confidence are treated as noise and never listed


def prominence(conf: float, bbox, w: int, h: int) -> float:
    """How 'main' an object looks: confident, large and close to the image centre."""
    x1, y1, x2, y2 = bbox
    area = max(0.0, x2 - x1) * max(0.0, y2 - y1) / (w * h)
    dist = math.hypot((x1 + x2) / 2 - w / 2, (y1 + y2) / 2 - h / 2) / math.hypot(w / 2, h / 2)
    return conf * math.sqrt(area) * (1 - 0.5 * dist)


def class_index(db: Session) -> dict[str, int]:
    """Model class name (lower case) -> category id. A category may list several names: "cup, mug"."""
    out: dict[str, int] = {}
    for c in db.scalars(select(Category).where(Category.model_class.is_not(None)).order_by(Category.id)):
        for name in (c.model_class or "").split(","):
            if name.strip():
                out.setdefault(name.strip().lower(), c.id)
    return out


class RecognitionService:
    """Coordinates the recognition process: validation -> preparation -> YOLO -> review -> confirmation."""

    def __init__(self, db: Session, detector: ObjectDetector, images: ImageService):
        self.db, self.detector, self.images = db, detector, images

    def create(self, data: bytes, source: str, user_id: int | None = None,
               focus: str = "all", known_only: bool | None = None) -> RecognitionOperation:
        img = self.images.validate(data)  # ImageError -> 400
        cfg = get_settings(self.db)
        arr = self.images.preprocess(img, cfg["max_image_px"])
        if known_only is None:
            known_only = cfg["known_only"]
        op = RecognitionOperation(status=PROCESSING, source=source,
                                  image_path=self.images.save(arr),
                                  confidence_threshold=cfg["confidence_threshold"], user_id=user_id,
                                  options={"focus": focus, "known_only": known_only,
                                           "min_area_pct": cfg["min_area_pct"], "ignored": 0})
        self.db.add(op)
        self.db.commit()
        return op

    def process(self, op: RecognitionOperation) -> RecognitionOperation:
        cfg = get_settings(self.db)
        op.status, op.error = PROCESSING, None
        op.detections.clear()
        self.db.commit()
        try:
            self.detector.set_weights(cfg["model_weights"])  # the model can be swapped without code changes
            arr = cv2.imread(str(Path(settings.upload_dir) / op.image_path))
            if arr is None:
                raise RuntimeError("Could not read the image file")
            dets = self.detector.detect(arr, floor_conf=DETECT_FLOOR)
            op.model_version = self.detector.model_version
            op.confidence_threshold = cfg["confidence_threshold"]
            cats = class_index(self.db)
            opts = {"focus": "all", "known_only": cfg["known_only"], "min_area_pct": cfg["min_area_pct"],
                    **(op.options or {})}
            h, w = arr.shape[:2]
            kept, ignored = [], 0
            for d in dets:
                x1, y1, x2, y2 = d.bbox
                area_pct = max(0.0, x2 - x1) * max(0.0, y2 - y1) / (w * h) * 100
                if (opts["known_only"] and d.category.lower() not in cats) or area_pct < opts["min_area_pct"]:
                    ignored += 1  # background / unknown class / too small
                    continue
                kept.append(d)
            # "single item" mode keeps the most prominent object; the others stay listed but removed
            best = max(kept, key=lambda d: prominence(d.confidence, d.bbox, w, h), default=None) \
                if opts["focus"] == "single" else None
            for d in kept:
                unknown = d.confidence < cfg["confidence_threshold"]  # not confident -> UNKNOWN, no label
                op.detections.append(DetectionResult(
                    class_name=d.category, category_id=None if unknown else cats.get(d.category.lower()),
                    confidence=round(d.confidence, 4), bbox=list(d.bbox), quantity=1,
                    low_confidence=unknown, removed=best is not None and d is not best))
            op.options = {**opts, "ignored": ignored}  # reassigned so the JSON change is saved
            if kept:
                op.status = PENDING_REVIEW
            else:
                op.status = REJECTED
                op.error = ("No items from your categories were found"
                            + (f" ({ignored} other objects ignored)" if ignored else ""))
        except Exception as e:  # model or image error: the operation becomes FAILED, the app keeps running
            op.status, op.error = FAILED, str(e)[:480]
        self.db.commit()
        return op

    def confirm(self, op: RecognitionOperation, corrections, mode: str = "set",
                zero_missing: bool = False, user_id: int | None = None):
        if op.status != PENDING_REVIEW:
            raise ValueError("The operation is not awaiting confirmation")
        by_id = {d.id: d for d in op.detections}
        for c in corrections:
            d = by_id.get(c.detection_id)
            if d:
                d.removed = c.removed
                if c.quantity is not None:
                    d.quantity = c.quantity
                if c.new_category_name:
                    d.category_id = self._category_named(c.new_category_name.strip(),
                                                         None if d.low_confidence else d.class_name)
                    d.low_confidence = False
                elif c.category_id is not None:
                    d.category_id = c.category_id
                    d.low_confidence = False
        unknown = [d for d in op.detections if not d.removed and d.category_id is None and d.low_confidence]
        if unknown:
            self.db.rollback()
            n = len(unknown)
            them = "them" if n > 1 else "it"
            raise ValueError(f"{n} unknown object{'s' if n > 1 else ''}: choose a category for {them} "
                             f"or remove {them} before confirming")
        self._assign_unmapped(op)
        inv = InventoryService(self.db)
        changes = inv.apply_operation(op, mode, zero_missing, user_id)
        return changes, inv.low_stock()

    def _category_named(self, name: str, model_class: str | None) -> int:
        """Existing category with this name (case-insensitive) or a new one. Renaming a confident detection
        also links its model class, so the same object is recognised under the new name next time."""
        cat = next((c for c in self.db.scalars(select(Category)) if c.name.lower() == name.lower()), None)
        if cat is None:
            cat = Category(name=name, model_class=model_class)
            self.db.add(cat)
            self.db.flush()
        elif model_class and model_class.lower() not in class_index(self.db):
            cat.model_class = ", ".join(filter(None, [cat.model_class, model_class]))
        return cat.id

    def _assign_unmapped(self, op: RecognitionOperation):
        """Confident detections without a category get one named after the model class, so they are not
        silently skipped. It can be renamed later on the Categories page."""
        index = class_index(self.db)
        for d in op.detections:
            if d.removed or d.category_id is not None or d.low_confidence:
                continue
            cid = index.get(d.class_name.lower())
            if cid is None:
                name = d.class_name
                if self.db.scalar(select(Category.id).where(Category.name == name)):
                    name = f"{d.class_name} (auto)"
                cat = Category(name=name, model_class=d.class_name)
                self.db.add(cat)
                self.db.flush()
                cid = index[d.class_name.lower()] = cat.id
            d.category_id = cid

    def reject(self, op: RecognitionOperation):
        op.status = REJECTED
        self.db.commit()
