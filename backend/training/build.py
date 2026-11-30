"""Merges the downloaded/imported samples into one YOLO dataset with train/val/test splits."""

import json
import random
import shutil
from collections import Counter
from pathlib import Path

from .config import data_dir


def dataset_dir(cfg: dict) -> Path:
    return data_dir(cfg) / "datasets" / cfg["name"]


def clip(v: float) -> float:
    return min(1.0, max(0.0, v))


def yolo_lines(boxes: list, ids: dict[str, int]) -> list[str]:
    out = []
    for cls, x1, y1, x2, y2 in boxes:
        x1, y1, x2, y2 = clip(x1), clip(y1), clip(x2), clip(y2)
        w, h = x2 - x1, y2 - y1
        if w <= 0.002 or h <= 0.002:  # degenerate box
            continue
        out.append(f"{ids[cls]} {(x1 + x2) / 2:.6f} {(y1 + y2) / 2:.6f} {w:.6f} {h:.6f}")
    return out


def split_samples(samples: list[dict], val: float, test: float, seed: int) -> dict[str, list[dict]]:
    """Random split that keeps every class represented in val/test where possible (rarest class first)."""
    rng = random.Random(seed)
    samples = sorted(samples, key=lambda s: s["file"])
    rng.shuffle(samples)
    n = len(samples)
    n_val, n_test = round(n * val), round(n * test)
    if n >= 3:
        n_val = max(n_val, 1) if val > 0 else 0
        n_test = max(n_test, 1) if test > 0 else 0
    # put one image of every class into val first (so per-class validation metrics exist)
    first: dict[str, dict] = {}
    for s in samples:
        for c in {b[0] for b in s["boxes"]}:
            first.setdefault(c, s)
    seeded = list({id(s): s for s in first.values()}.values())[:n_val]
    rest = [s for s in samples if all(s is not x for x in seeded)]
    val_set = seeded + rest[: n_val - len(seeded)]
    rest = rest[n_val - len(seeded) :]
    return {"val": val_set, "test": rest[:n_test], "train": rest[n_test:]}


def build(cfg: dict, samples: list[dict], log=print) -> Path:
    if not samples:
        raise RuntimeError("No samples - run the download/import step first")
    out = dataset_dir(cfg)
    if out.exists():
        shutil.rmtree(out)
    classes = list(cfg["classes"].keys())
    ids = {c: i for i, c in enumerate(classes)}
    seen, unique = set(), []
    for s in samples:  # the same file can be selected by two sources/splits
        if s["file"] not in seen and Path(s["file"]).exists():
            seen.add(s["file"])
            unique.append(s)
    parts = split_samples(unique, cfg["split"]["val"], cfg["split"]["test"], cfg["split"]["seed"])
    summary = {"name": cfg["name"], "classes": classes, "splits": {}}
    for split, items in parts.items():
        (out / "images" / split).mkdir(parents=True, exist_ok=True)
        (out / "labels" / split).mkdir(parents=True, exist_ok=True)
        counts: Counter = Counter()
        for i, s in enumerate(items):
            src = Path(s["file"])
            stem = f"{s['source']}_{i:06d}_{src.stem}"
            shutil.copy2(src, out / "images" / split / f"{stem}{src.suffix.lower()}")
            lines = yolo_lines(s["boxes"], ids)
            (out / "labels" / split / f"{stem}.txt").write_text("\n".join(lines) + ("\n" if lines else ""))
            counts.update(b[0] for b in s["boxes"])
        summary["splits"][split] = {"images": len(items), "boxes": dict(sorted(counts.items()))}
        log(f"  {split}: {len(items)} images")
    names = "\n".join(f"  {i}: {c}" for c, i in ids.items())
    (out / "data.yaml").write_text(
        f"path: {out.resolve().as_posix()}\ntrain: images/train\nval: images/val\ntest: images/test\n"
        f"names:\n{names}\n",
        encoding="utf-8",
    )
    (out / "summary.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")
    log(f"Dataset written to {out}")
    return out
