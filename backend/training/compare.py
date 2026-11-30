"""Fair comparison of trained models and stock COCO models on the same held-out images.

Only Open Images test-split images are used: stock COCO models were trained on COCO train2017,
so COCO images would flatter them. Stock COCO models are scored in their own class space (ground
truth remapped to COCO ids); classes a model cannot output are left out of its mean, and the
"shared classes" mean compares every model on exactly the same classes.
"""

import json
import shutil
from pathlib import Path

from .build import dataset_dir
from .run import _device, run_dir


def _subset(cfg: dict, out: Path, names: dict[int, str], remap: dict[int, int] | None) -> Path:
    """Copies the Open Images test images into `out`, optionally remapping label ids."""
    src = dataset_dir(cfg)
    if out.exists():
        shutil.rmtree(out)
    (out / "images" / "test").mkdir(parents=True)
    (out / "labels" / "test").mkdir(parents=True)
    for img in (src / "images" / "test").glob("openimages_*"):
        lines = []
        for ln in (src / "labels" / "test" / f"{img.stem}.txt").read_text().splitlines():
            parts = ln.split()
            if not parts:
                continue
            cid = int(parts[0])
            if remap is not None:
                if cid not in remap:
                    continue  # the stock model has no such class - not counted against it
                cid = remap[cid]
            lines.append(" ".join([str(cid), *parts[1:]]))
        shutil.copy2(img, out / "images" / "test" / img.name)
        (out / "labels" / "test" / f"{img.stem}.txt").write_text("\n".join(lines) + ("\n" if lines else ""))
    yml = "\n".join(f"  {i}: {n}" for i, n in names.items())
    (out / "data.yaml").write_text(
        f"path: {out.resolve().as_posix()}\ntrain: images/test\nval: images/test\ntest: images/test\n"
        f"names:\n{yml}\n",
        encoding="utf-8",
    )
    return out / "data.yaml"


def compare(cfg: dict, weights: list[str], log=print) -> dict:
    from ultralytics import YOLO

    classes = list(cfg["classes"].keys())
    work = run_dir(cfg) / "compare"
    results = {}
    for w in weights:
        model = YOLO(w)
        mnames = {int(k): v for k, v in model.names.items()}
        if [mnames[i] for i in sorted(mnames)] == classes:
            remap, label = None, "trained"
            back = {i: c for i, c in enumerate(classes)}
        else:  # stock model: unified class -> the model's own id via its COCO name
            by_name = {v.lower(): k for k, v in mnames.items()}
            remap, back = {}, {}
            for uid, c in enumerate(classes):
                for n in cfg["classes"][c].get("coco") or []:
                    if n.lower() in by_name:
                        remap[uid] = by_name[n.lower()]
                        back[by_name[n.lower()]] = c
                        break
            label = "stock"
        data = _subset(cfg, work / Path(w).stem, mnames, remap)
        m = model.val(
            data=str(data),
            split="test",
            imgsz=cfg["train"]["imgsz"],
            device=_device(cfg),
            project=str(work),
            name=f"val_{Path(w).stem}",
            exist_ok=True,
            verbose=False,
            plots=False,
        )
        ap = {
            back[int(c)]: round(float(a), 4)
            for c, a in zip(m.box.ap_class_index, m.box.ap50)
            if int(c) in back
        }
        results[w] = {"kind": label, "ap50": ap}
    shared = set.intersection(*(set(r["ap50"]) for r in results.values())) if results else set()
    for r in results.values():
        r["map50_own_classes"] = round(sum(r["ap50"].values()) / max(len(r["ap50"]), 1), 4)
        r["map50_shared_classes"] = round(sum(r["ap50"][c] for c in shared) / max(len(shared), 1), 4)
    out = {
        "images": "Open Images test split (never used for training)",
        "shared_classes": sorted(shared),
        "models": results,
    }
    (run_dir(cfg) / "compare.json").write_text(json.dumps(out, indent=2), encoding="utf-8")
    log(f"Comparison on {len(shared)} shared classes (AP@0.5):")
    log(f"  {'class':<20}" + "".join(f"{Path(w).stem[:18]:>20}" for w in weights))
    for c in sorted(shared):
        log(f"  {c:<20}" + "".join(f"{results[w]['ap50'][c]:>20.3f}" for w in weights))
    log(f"  {'MEAN (shared)':<20}" + "".join(f"{results[w]['map50_shared_classes']:>20.3f}" for w in weights))
    for w in weights:
        r = results[w]
        log(f"  {Path(w).name}: {len(r['ap50'])} classes measured, mean AP@0.5 {r['map50_own_classes']:.3f}")
    return out
