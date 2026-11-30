"""Training, evaluation and export (Ultralytics YOLO, transfer learning from pretrained weights)."""

import json
import shutil
from datetime import datetime
from pathlib import Path

from .build import dataset_dir
from .config import BACKEND_DIR, data_dir


def run_dir(cfg: dict) -> Path:
    return data_dir(cfg) / "runs" / cfg["name"]


def _device(cfg: dict):
    import torch

    dev = cfg["train"].get("device", "auto")
    if dev == "auto":
        return 0 if torch.cuda.is_available() else "cpu"
    return dev


def train(cfg: dict, resume: bool = False, log=print) -> Path:
    from ultralytics import YOLO

    t = cfg["train"]
    data = dataset_dir(cfg) / "data.yaml"
    if not data.exists():
        raise RuntimeError("No dataset - run the prepare step first")
    out = run_dir(cfg)
    last = out / "weights" / "last.pt"
    dev = _device(cfg)
    log(
        f"Training on {'GPU ' + str(dev) if dev != 'cpu' else 'CPU (slow)'}: model={t['model']} "
        f"epochs={t['epochs']} imgsz={t['imgsz']} batch={t['batch']} {t.get('args') or ''}"
    )
    if resume and last.exists():
        YOLO(str(last)).train(resume=True)
    else:
        YOLO(t["model"]).train(  # transfer learning: start from pretrained weights
            data=str(data),
            epochs=t["epochs"],
            imgsz=t["imgsz"],
            batch=t["batch"],
            device=dev,
            patience=t["patience"],
            save_period=t.get("save_period", -1),
            workers=t.get("workers", 2),
            project=str(out.parent),
            name=out.name,
            exist_ok=True,
            plots=True,
            **(t.get("args") or {}),  # any other Ultralytics train argument (freeze, lr0, optimizer, ...)
        )
    best = out / "weights" / "best.pt"
    if not best.exists():
        raise RuntimeError("Training finished without best.pt")
    log(f"Best checkpoint: {best}")
    return best


def evaluate(cfg: dict, weights: Path | None = None, log=print) -> dict:
    from ultralytics import YOLO

    weights = weights or run_dir(cfg) / "weights" / "best.pt"
    data = dataset_dir(cfg) / "data.yaml"
    test_dir = dataset_dir(cfg) / "images" / "test"
    split = "test" if test_dir.exists() and any(test_dir.iterdir()) else "val"
    m = YOLO(str(weights)).val(
        data=str(data),
        split=split,
        imgsz=cfg["train"]["imgsz"],
        device=_device(cfg),
        project=str(run_dir(cfg)),
        name=f"eval_{split}",
        exist_ok=True,
        verbose=False,
    )
    names = m.names
    per_class = {
        names[int(c)]: {"ap50": round(float(a50), 4), "ap50_95": round(float(a), 4)}
        for c, a50, a in zip(m.box.ap_class_index, m.box.ap50, m.box.ap)
    }
    result = {
        "split": split,
        "weights": str(weights),
        "evaluated_at": datetime.now().isoformat(timespec="seconds"),
        "map50": round(float(m.box.map50), 4),
        "map50_95": round(float(m.box.map), 4),
        "precision": round(float(m.box.mp), 4),
        "recall": round(float(m.box.mr), 4),
        "per_class": per_class,
        "classes_without_test_data": [n for i, n in names.items() if n not in per_class],
    }
    (run_dir(cfg) / f"metrics_{split}.json").write_text(json.dumps(result, indent=2), encoding="utf-8")
    log(f"Evaluation on the {split} split (images never used for training):")
    log(
        f"  mAP@0.5 {result['map50']:.3f}   mAP@0.5:0.95 {result['map50_95']:.3f}   "
        f"precision {result['precision']:.3f}   recall {result['recall']:.3f}"
    )
    for n, v in sorted(per_class.items(), key=lambda kv: kv[1]["ap50"]):
        log(f"  {n:<22} AP@0.5 {v['ap50']:.3f}")
    return result


def export(cfg: dict, log=print) -> Path:
    """Copies best.pt into backend/models/<name>.pt (+ metadata) and exports extra formats if configured."""
    from ultralytics import YOLO

    best = run_dir(cfg) / "weights" / "best.pt"
    if not best.exists():
        raise RuntimeError("No trained model - run the train step first")
    dest = BACKEND_DIR / "models" / f"{cfg['name']}.pt"
    if cfg["export"].get("install", True):
        dest.parent.mkdir(exist_ok=True)
        shutil.copy2(best, dest)
        metrics = {}
        for f in run_dir(cfg).glob("metrics_*.json"):
            metrics = json.loads(f.read_text(encoding="utf-8"))
        (dest.with_suffix(".json")).write_text(
            json.dumps(
                {
                    "name": cfg["name"],
                    "classes": list(cfg["classes"].keys()),
                    "base_model": cfg["train"]["model"],
                    "exported_at": datetime.now().isoformat(timespec="seconds"),
                    "metrics": metrics,
                },
                indent=2,
            ),
            encoding="utf-8",
        )
        log(
            f"Installed: models/{dest.name}  ->  Settings -> Model weights file: ./models/{dest.name}"
            f"  (Docker: /srv/models/{dest.name})"
        )
    for fmt in cfg["export"].get("formats") or []:
        try:
            path = YOLO(str(best)).export(format=fmt, imgsz=cfg["train"]["imgsz"])
            log(f"Exported {fmt}: {path}")
        except Exception as e:  # e.g. the onnx package is not installed
            log(f"Export to {fmt} failed: {e}")
    return dest
