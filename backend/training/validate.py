"""Dataset validation: catches broken images and labels before spending GPU time on them."""

from collections import Counter
from pathlib import Path

import yaml
from PIL import Image

IMG_EXT = {".jpg", ".jpeg", ".png"}


def validate(dataset: Path, min_per_class: int = 10) -> dict:
    """Returns {"errors": [...], "warnings": [...], "counts": {split: {class: boxes}}}."""
    errors, warnings = [], []
    yml = dataset / "data.yaml"
    if not yml.exists():
        return {"errors": [f"missing {yml}"], "warnings": [], "counts": {}}
    d = yaml.safe_load(yml.read_text(encoding="utf-8"))
    names = d["names"] if isinstance(d["names"], dict) else dict(enumerate(d["names"]))
    counts: dict[str, Counter] = {}
    for split in ("train", "val", "test"):
        if not d.get(split):
            continue
        img_dir, lbl_dir = dataset / d[split], dataset / d[split].replace("images", "labels", 1)
        imgs = [p for p in img_dir.glob("*") if p.suffix.lower() in IMG_EXT] if img_dir.exists() else []
        c: Counter = Counter()
        if not imgs and split != "test":
            errors.append(f"{split}: no images")
        for img in imgs:
            try:
                with Image.open(img) as im:
                    im.verify()
            except Exception:
                errors.append(f"{split}: unreadable image {img.name}")
                continue
            lbl = lbl_dir / (img.stem + ".txt")
            if not lbl.exists():
                errors.append(f"{split}: no label file for {img.name}")
                continue
            lines = [ln for ln in lbl.read_text().splitlines() if ln.strip()]
            if not lines:
                warnings.append(f"{split}: {img.name} has no objects (background image)")
            for ln in lines:
                parts = ln.split()
                try:
                    cls, cx, cy, w, h = int(parts[0]), *map(float, parts[1:])
                    assert len(parts) == 5
                except Exception:
                    errors.append(f"{split}: malformed line in {lbl.name}: {ln!r}")
                    continue
                if cls not in names:
                    errors.append(f"{split}: class id {cls} not in data.yaml ({lbl.name})")
                if not (0 <= cx <= 1 and 0 <= cy <= 1 and 0 < w <= 1 and 0 < h <= 1):
                    errors.append(f"{split}: box outside the image in {lbl.name}: {ln}")
                c[names.get(cls, str(cls))] += 1
        counts[split] = c
    for name in names.values():
        n = counts.get("train", Counter())[name]
        if n < min_per_class:
            warnings.append(f"class '{name}': only {n} training boxes (aim for {min_per_class}+)")
        if "val" in counts and counts["val"][name] == 0:
            warnings.append(f"class '{name}': no validation boxes - its accuracy cannot be measured")
    return {"errors": errors, "warnings": warnings, "counts": {k: dict(v) for k, v in counts.items()}}


def report(result: dict, log=print) -> bool:
    for split, c in result["counts"].items():
        log(f"  {split}: {sum(c.values())} boxes - " + ", ".join(f"{k} {v}" for k, v in sorted(c.items())))
    for w in result["warnings"][:30]:
        log(f"  WARNING {w}")
    for e in result["errors"][:30]:
        log(f"  ERROR   {e}")
    if len(result["errors"]) > 30:
        log(f"  ... and {len(result['errors']) - 30} more errors")
    ok = not result["errors"]
    log(
        "Dataset is valid."
        if ok
        else f"Dataset has {len(result['errors'])} error(s) - fix them before training."
    )
    return ok
