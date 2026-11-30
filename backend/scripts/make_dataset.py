"""Building a YOLO training dataset (fine-tuning).

Two sources:

  # A) From the system: confirmed recognition operations (with the user's corrected categories/quantities)
  #    become training examples - the more you use the system, the better the dataset.
  python -m scripts.make_dataset --from-db --out dataset

  # B) From a folder of photos: the existing model generates initial labels, which must be reviewed
  #    (e.g. with labelImg / CVAT) before training. --classes restricts the classes.
  python -m scripts.make_dataset --images photos/ --weights yolo11n.pt --classes bottle,cup --out dataset

Result: dataset/{images,labels}/{train,val} and dataset/data.yaml. Then:

  yolo detect train data=dataset/data.yaml model=yolo11n.pt epochs=50 imgsz=640
  python -m scripts.evaluate map --data dataset/data.yaml --weights runs/detect/train/weights/best.pt

Then set best.pt under Settings -> Model weights file.
"""
import argparse
from pathlib import Path

import cv2

from app.services.training_service import Sample, collect, write_dataset

IMG_EXT = {".jpg", ".jpeg", ".png"}


def collect_from_db() -> list[Sample]:
    """Samples from confirmed operations."""
    from app.db import SessionLocal

    with SessionLocal() as db:
        return collect(db)[0]


def collect_from_folder(folder: str, weights: str, conf: float, only: set[str] | None):
    from app.services.object_detector import ObjectDetector

    det = ObjectDetector(weights)
    out = []
    for path in sorted(Path(folder).iterdir()):
        if path.suffix.lower() not in IMG_EXT:
            continue
        img = cv2.imread(str(path))
        if img is None:
            print(f"! skipped (unreadable): {path.name}")
            continue
        boxes = [(d.category, list(d.bbox)) for d in det.detect(img)
                 if d.confidence >= conf and (not only or d.category in only)]
        if boxes:
            out.append(Sample(path, boxes))
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    src = ap.add_mutually_exclusive_group(required=True)
    src.add_argument("--from-db", action="store_true")
    src.add_argument("--images")
    ap.add_argument("--weights", default="yolo11n.pt")
    ap.add_argument("--conf", type=float, default=0.5)
    ap.add_argument("--classes", help="comma-separated classes (only with --images)")
    ap.add_argument("--val", type=float, default=0.2, help="validation split fraction")
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--out", default="dataset")
    a = ap.parse_args()

    only = set(a.classes.split(",")) if a.classes else None
    samples = collect_from_db() if a.from_db else collect_from_folder(a.images, a.weights, a.conf, only)
    if not samples:
        raise SystemExit("No labelled images found - dataset not created.")
    classes, n_train, n_val = write_dataset(samples, Path(a.out), a.val, a.seed)
    print(f"Created {a.out}/: train={n_train}, val={n_val}, classes={classes}")
    print(f"Training: yolo detect train data={a.out}/data.yaml model={a.weights} epochs=50 imgsz=640")


if __name__ == "__main__":
    main()
