"""Source "app": what the organizations taught the app.

Reads the app's own database: every confirmed recognition (with the users' corrections and
removed detections) and every 'Teach a new item' photo. The label of a box is the category's
training label (its first model class, or its name), so corrections become right answers and
taught items become new classes.

  sources:
    app:
      enabled: true
      organizations: []        # [] = all organizations, or a list of ids
      add_new_classes: true    # classes found in the app are added to the model's classes
      mix_coco: true           # new classes that COCO also has get COCO examples too (less forgetting)
"""

import json
from pathlib import Path

from PIL import Image

from .config import data_dir, source_names
from .sources import read_manifest, write_manifest


def _root(cfg: dict) -> Path:
    return data_dir(cfg) / "raw" / "app"


def _coco_names() -> set[str]:
    try:
        from ultralytics import YOLO

        return {n.lower() for n in YOLO("yolo11n.pt").names.values()}
    except Exception:  # no ultralytics / no internet: simply no COCO mixing
        return set()


def extend_classes(cfg: dict):
    """Adds the classes discovered in the app (saved by import_app) to the configuration."""
    sc = cfg["sources"].get("app", {})
    if not (sc.get("enabled") and sc.get("add_new_classes", True)):
        return
    found = _root(cfg) / "classes.json"
    if not found.exists():
        return
    for name, names in json.loads(found.read_text(encoding="utf-8")).items():
        cfg["classes"].setdefault(name, names)


def import_app(cfg: dict, log=print) -> list[dict]:
    from sqlalchemy import select

    from app.db import SessionLocal
    from app.models import Organization
    from app.services.training_service import collect
    from app.tenancy import set_org

    sc = cfg["sources"]["app"]
    wanted = set(sc.get("organizations") or [])
    mapping = source_names(cfg, "app")
    coco = _coco_names() if sc.get("mix_coco", True) else set()
    discovered: dict[str, dict] = {}
    samples, corrected = [], 0
    with SessionLocal() as db:
        orgs = [o for o in db.scalars(select(Organization)) if not wanted or o.id in wanted]
        for org in orgs:
            set_org(db, org.id)  # one organization at a time (its categories, photos)
            got, fixed = collect(db)
            corrected += fixed
            for s in got:
                try:
                    with Image.open(s.path) as im:
                        w, h = im.size
                except Exception:
                    continue
                boxes = []
                for label, (x1, y1, x2, y2) in s.boxes:
                    cls = mapping.get(label)
                    if cls is None and sc.get("add_new_classes", True):
                        cls = label
                        names = {"app": [label]}
                        if label in coco:
                            names["coco"] = [label]
                        discovered.setdefault(label, names)
                        mapping[label] = label
                    if cls is not None:
                        boxes.append([cls, x1 / w, y1 / h, x2 / w, y2 / h])
                if boxes:
                    samples.append({"file": str(s.path), "source": "app", "boxes": boxes})
            set_org(db, None)
    root = _root(cfg)
    root.mkdir(parents=True, exist_ok=True)
    (root / "classes.json").write_text(json.dumps(discovered, indent=2), encoding="utf-8")
    extend_classes(cfg)
    write_manifest(root / "manifest.jsonl", samples)
    log(f"App: {len(samples)} labelled photos from {len(orgs)} organization(s), {corrected} corrected labels, "
        f"{len(discovered)} new class(es): {sorted(discovered)}")
    return samples


def manifest(cfg: dict) -> list[dict]:
    return read_manifest(_root(cfg) / "manifest.jsonl")
