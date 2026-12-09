"""Turns confirmed recognition operations into a YOLO training dataset.

Every operation the user confirmed (with their label corrections and removed detections) is a labelled
example: the class of a box is the YOLO class of the category the user chose, so fixing "cup" -> "bottle"
in the review teaches the model the right label.
"""

import io
import random
import shutil
import zipfile
from dataclasses import dataclass
from pathlib import Path

import cv2
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..config import settings
from ..models import CONFIRMED, Category, RecognitionOperation, TrainingSample

TARGET_PER_CLASS = 100  # recommended minimum number of labelled boxes per class
MIN_PER_CLASS = 30  # below this a class is unlikely to be learned reliably


@dataclass
class Sample:
    path: Path
    boxes: list  # [(class_name, [x1, y1, x2, y2]), ...]
    op_id: int = 0


def yolo_line(cls_id: int, bbox, w: int, h: int) -> str:
    x1, y1, x2, y2 = bbox
    x1, x2 = max(0, min(x1, w)), max(0, min(x2, w))
    y1, y2 = max(0, min(y1, h)), max(0, min(y2, h))
    return f"{cls_id} {(x1 + x2) / 2 / w:.6f} {(y1 + y2) / 2 / h:.6f} {(x2 - x1) / w:.6f} {(y2 - y1) / h:.6f}"


def category_label(cat: Category) -> str:
    """The training label of a category: its first model class, or its own name (a new class)."""
    return ((cat.model_class or "").split(",")[0].strip() or cat.name).lower()


def collect(db: Session) -> tuple[list[Sample], int]:
    """(labelled samples, number of boxes whose label was corrected by the user).

    Samples come from (1) confirmed recognitions, with the user's corrections and removals, and
    (2) 'Teach a new item' photos. The session decides the organization(s) they come from."""
    cats = {c.id: c for c in db.scalars(select(Category))}
    samples, corrected = [], 0
    ops = db.scalars(
        select(RecognitionOperation)
        .where(RecognitionOperation.status == CONFIRMED)
        .order_by(RecognitionOperation.id)
    )
    for op in ops:
        path = Path(settings.upload_dir) / op.image_path
        boxes = []
        for d in op.detections:
            cat = cats.get(d.category_id)
            if d.removed or cat is None:
                continue
            # the first listed model class is the training label; categories without one (e.g. objects the
            # model did not know) use their own name, which teaches the model a new class
            label = category_label(cat)
            boxes.append((label, list(d.bbox)))
            names = {n.strip().lower() for n in (cat.model_class or "").split(",")}
            corrected += d.class_name.lower() not in names
        if boxes and path.exists():
            samples.append(Sample(path, boxes, op.id))
    for t in db.scalars(select(TrainingSample).order_by(TrainingSample.id)):
        cat, path = cats.get(t.category_id), Path(settings.upload_dir) / t.image_path
        if cat is None or not path.exists():
            continue
        x1, y1, x2, y2 = t.bbox
        samples.append(
            Sample(path, [(category_label(cat), [x1 * t.width, y1 * t.height, x2 * t.width, y2 * t.height])])
        )
    return samples, corrected


def stats(db: Session) -> dict:
    samples, corrected = collect(db)
    per: dict[str, dict] = {}
    for s in samples:
        for cls in {c for c, _ in s.boxes}:
            per.setdefault(cls, {"boxes": 0, "images": 0})["images"] += 1
        for cls, _ in s.boxes:
            per[cls]["boxes"] += 1
    classes = [{"name": n, **v, "target": TARGET_PER_CLASS} for n, v in sorted(per.items())]
    return {
        "images": len(samples),
        "boxes": sum(c["boxes"] for c in classes),
        "corrected": corrected,
        "taught": db.scalar(select(func.count(TrainingSample.id))) or 0,
        "classes": classes,
        "target": TARGET_PER_CLASS,
        "minimum": MIN_PER_CLASS,
        "ready": len(classes) > 0 and all(c["boxes"] >= TARGET_PER_CLASS for c in classes),
    }


def write_dataset(
    samples: list[Sample], out: Path, val_frac: float = 0.2, seed: int = 42, with_path: bool = True
):
    """Writes images/{train,val}, labels/{train,val} and data.yaml. Returns (classes, n_train, n_val)."""
    classes = sorted({c for s in samples for c, _ in s.boxes})
    ids = {c: i for i, c in enumerate(classes)}
    samples = list(samples)
    random.Random(seed).shuffle(samples)
    n_val = max(1, round(len(samples) * val_frac)) if len(samples) > 1 else 0
    if out.exists():
        shutil.rmtree(out)
    for i, s in enumerate(samples):
        split = "val" if i < n_val else "train"
        (out / "images" / split).mkdir(parents=True, exist_ok=True)
        (out / "labels" / split).mkdir(parents=True, exist_ok=True)
        stem = f"{i:05d}_{s.path.stem}"
        img = cv2.imread(str(s.path))
        h, w = img.shape[:2]
        cv2.imwrite(str(out / "images" / split / f"{stem}.jpg"), img, [cv2.IMWRITE_JPEG_QUALITY, 95])
        (out / "labels" / split / f"{stem}.txt").write_text(
            "\n".join(yolo_line(ids[c], b, w, h) for c, b in s.boxes) + "\n"
        )
    if not (out / "images" / "val").exists():  # a single image: val = train
        shutil.copytree(out / "images" / "train", out / "images" / "val")
        shutil.copytree(out / "labels" / "train", out / "labels" / "val")
    names = "\n".join(f"  {i}: {c}" for c, i in ids.items())
    head = f"path: {out.resolve().as_posix()}\n" if with_path else ""
    (out / "data.yaml").write_text(f"{head}train: images/train\nval: images/val\nnames:\n{names}\n")
    return classes, len(samples) - n_val, n_val


def build_zip(db: Session, val_frac: float = 0.2, seed: int = 42, work_dir: Path | None = None) -> bytes:
    """A ready-to-train dataset as a ZIP (data.yaml has no absolute path, so it works anywhere)."""
    samples, _ = collect(db)
    if not samples:
        raise ValueError("No confirmed photos with labelled objects yet")
    tmp = (work_dir or Path(settings.upload_dir)) / "_dataset_export"
    try:
        write_dataset(samples, tmp, val_frac, seed, with_path=False)
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
            for f in sorted(tmp.rglob("*")):
                if f.is_file():
                    z.write(f, f.relative_to(tmp).as_posix())
        return buf.getvalue()
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
