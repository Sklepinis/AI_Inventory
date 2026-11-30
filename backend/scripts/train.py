"""Train (fine-tune) the detection model on your own photos.

Usage (from the backend/ directory, with the virtual environment active):

  # A) a dataset ZIP downloaded from the app (Settings -> Training data) or a Roboflow YOLO export
  python -m scripts.train --zip C:\\Users\\me\\Downloads\\training_dataset.zip

  # B) an already extracted dataset folder / data.yaml
  python -m scripts.train --data dataset/data.yaml

  # C) build the dataset from the local database's confirmed photos
  python -m scripts.train --from-db

Useful options:  --model yolo11s.pt   --epochs 80   --imgsz 640   --batch 16   --name custom   --device 0

The best weights are copied to models/<name>.pt. To use them: Settings -> Model weights file ->
./models/<name>.pt  (Docker: /srv/models/<name>.pt).
"""
import argparse
import shutil
import zipfile
from datetime import datetime
from pathlib import Path


def find_yaml(root: Path) -> Path:
    found = sorted(root.rglob("data.yaml")) or sorted(root.rglob("*.yaml"))
    if not found:
        raise SystemExit(f"No data.yaml found in {root}")
    return found[0]


def absolutize(yaml_path: Path) -> Path:
    """Makes the dataset paths absolute so training works from any directory (Roboflow exports use ../)."""
    import yaml

    cfg = yaml.safe_load(yaml_path.read_text(encoding="utf-8"))
    root = yaml_path.parent.resolve()
    cfg["path"] = root.as_posix()
    for key in ("train", "val", "test"):
        v = cfg.get(key)
        if isinstance(v, str):
            for cand in (v, v.replace("../", ""), v.lstrip("./")):
                if (root / cand).exists():
                    cfg[key] = cand
                    break
    out = root / "data_abs.yaml"
    out.write_text(yaml.safe_dump(cfg, sort_keys=False, allow_unicode=True), encoding="utf-8")
    return out


def summarize(yaml_path: Path):
    import yaml

    cfg = yaml.safe_load(yaml_path.read_text(encoding="utf-8"))
    root = Path(cfg["path"])
    names = cfg["names"]
    names = list(names.values()) if isinstance(names, dict) else list(names)
    n_train = len(list((root / cfg["train"]).glob("*"))) if (root / cfg["train"]).exists() else 0
    n_val = len(list((root / cfg["val"]).glob("*"))) if (root / cfg["val"]).exists() else 0
    print(f"Dataset: {n_train} training images, {n_val} validation images, classes: {names}")
    if n_train < 30:
        print("! Very few images - expect weak results. Aim for 100+ per class.")
    return names


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    src = ap.add_mutually_exclusive_group(required=True)
    src.add_argument("--zip", help="dataset ZIP (YOLO format)")
    src.add_argument("--data", help="data.yaml of an extracted dataset")
    src.add_argument("--from-db", action="store_true", help="build from confirmed operations in the local DB")
    ap.add_argument("--model", default="yolo11n.pt", help="starting weights (e.g. yolo11s.pt)")
    ap.add_argument("--epochs", type=int, default=60)
    ap.add_argument("--imgsz", type=int, default=640)
    ap.add_argument("--batch", type=int, default=16)
    ap.add_argument("--device", default="auto", help="auto, cpu, or a GPU index like 0")
    ap.add_argument("--name", default=f"custom_{datetime.now():%Y%m%d_%H%M}")
    ap.add_argument("--patience", type=int, default=20, help="stop early when validation stops improving")
    a = ap.parse_args()

    import torch
    from ultralytics import YOLO

    device = a.device
    if device == "auto":
        device = 0 if torch.cuda.is_available() else "cpu"
    print("Device:", "CPU (slow - install the CUDA build of PyTorch)" if device == "cpu"
          else torch.cuda.get_device_name(0))

    work = Path("runs") / "datasets" / a.name
    if a.zip:
        if work.exists():
            shutil.rmtree(work)
        work.mkdir(parents=True)
        with zipfile.ZipFile(a.zip) as z:
            z.extractall(work)
        data = absolutize(find_yaml(work))
    elif a.from_db:
        from app.db import SessionLocal
        from app.services.training_service import collect, write_dataset

        with SessionLocal() as db:
            samples, _ = collect(db)
        if not samples:
            raise SystemExit("No confirmed photos with labelled objects in the local database.")
        write_dataset(samples, work, 0.2, 42)
        data = work / "data.yaml"
    else:
        data = absolutize(Path(a.data))
    summarize(data)

    model = YOLO(a.model)
    model.train(data=str(data), epochs=a.epochs, imgsz=a.imgsz, batch=a.batch, device=device,
                project=str(Path("runs").resolve() / "detect"), name=a.name, patience=a.patience,
                workers=2, exist_ok=True, plots=True)

    best = Path("runs") / "detect" / a.name / "weights" / "best.pt"
    if not best.exists():
        raise SystemExit("Training finished but best.pt was not found.")
    metrics = YOLO(str(best)).val(data=str(data), imgsz=a.imgsz, device=device, verbose=False)
    print("\n=== Validation results (on the held-out validation images) ===")
    print(f"mAP@0.5: {metrics.box.map50:.3f}   mAP@0.5-0.95: {metrics.box.map:.3f}   "
          f"precision: {metrics.box.mp:.3f}   recall: {metrics.box.mr:.3f}")
    names = metrics.names  # {class id: name}; scores exist only for classes present in the validation set
    for cls_id, ap50 in zip(metrics.box.ap_class_index, metrics.box.ap50):
        print(f"  {names[int(cls_id)]:<20} AP@0.5 = {ap50:.3f}")
    missing = [n for i, n in names.items() if i not in set(int(c) for c in metrics.box.ap_class_index)]
    if missing:
        print(f"  (no validation images for: {', '.join(missing)} - add more photos of them)")

    dest = Path("models")
    dest.mkdir(exist_ok=True)
    shutil.copy(best, dest / f"{a.name}.pt")
    print(f"\nSaved: models/{a.name}.pt")
    print(f"Use it: Settings -> Model weights file -> ./models/{a.name}.pt"
          f"   (Docker: /srv/models/{a.name}.pt)")


if __name__ == "__main__":
    main()
