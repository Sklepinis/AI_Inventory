"""Data sources. Each one produces a manifest of samples:

    {"file": "<absolute image path>", "source": "coco", "boxes": [[class, x1, y1, x2, y2], ...]}

with box coordinates normalised to 0..1 and classes already mapped to the unified class names.
Only the selected classes are downloaded, capped at `max_per_class` images per class, so a subset stays
small (hundreds of MB) instead of the full datasets (hundreds of GB).
"""

import csv
import io
import json
import random
import time
import urllib.request
import zipfile
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from .config import data_dir, source_names

COCO_ANN_URL = "http://images.cocodataset.org/annotations/annotations_trainval2017.zip"
OI_CLASSES_URL = "https://storage.googleapis.com/openimages/v7/oidv7-class-descriptions-boxable.csv"
OI_BOX_URLS = {
    "validation": "https://storage.googleapis.com/openimages/v5/validation-annotations-bbox.csv",  # ~25 MB
    "test": "https://storage.googleapis.com/openimages/v5/test-annotations-bbox.csv",  # ~77 MB
    "train": "https://storage.googleapis.com/openimages/v6/oidv6-train-annotations-bbox.csv",  # ~2.3 GB
}
OI_IMAGE_URL = "https://open-images-dataset.s3.amazonaws.com/{split}/{image_id}.jpg"
USER_AGENT = "ai-inventory-training/1.0"


# ---------------------------------------------------------------- helpers
def fetch(url: str, dest: Path, retries: int = 3) -> Path:
    """Downloads url to dest (skipped if it already exists)."""
    if dest.exists() and dest.stat().st_size > 0:
        return dest
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(dest.suffix + ".part")
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(req, timeout=60) as r, open(tmp, "wb") as f:
                while chunk := r.read(1 << 20):
                    f.write(chunk)
            tmp.replace(dest)
            return dest
        except Exception:
            if attempt == retries - 1:
                tmp.unlink(missing_ok=True)
                raise
            time.sleep(2 * (attempt + 1))
    return dest


def fetch_many(items: list[tuple[str, Path]], workers: int = 8, log=print) -> list[Path]:
    """Parallel image download; failures are reported and skipped."""
    ok, failed = [], 0

    def one(item):
        url, dest = item
        try:
            return fetch(url, dest)
        except Exception:
            return None

    with ThreadPoolExecutor(workers) as ex:
        for i, res in enumerate(ex.map(one, items), 1):
            if res is None:
                failed += 1
            else:
                ok.append(res)
            if i % 50 == 0 or i == len(items):
                log(f"  images: {i}/{len(items)} ({failed} failed)")
    return ok


def select(image_classes: dict[str, set[str]], cap: int, seed: int) -> list[str]:
    """Greedy subset: rarest classes first, adding images until every class has `cap` images (if available)."""
    by_class: dict[str, list[str]] = defaultdict(list)
    for img, classes in image_classes.items():
        for c in classes:
            by_class[c].append(img)
    rng = random.Random(seed)
    for lst in by_class.values():
        lst.sort()
        rng.shuffle(lst)
    count: dict[str, int] = defaultdict(int)
    chosen: list[str] = []
    taken: set[str] = set()
    for c in sorted(by_class, key=lambda k: len(by_class[k])):
        for img in by_class[c]:
            if count[c] >= cap:
                break
            if img in taken:
                continue
            taken.add(img)
            chosen.append(img)
            for c2 in image_classes[img]:
                count[c2] += 1
    return chosen


def write_manifest(path: Path, samples: list[dict]):
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        for s in samples:
            f.write(json.dumps(s) + "\n")


def read_manifest(path: Path) -> list[dict]:
    if not path.exists():
        return []
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


# ---------------------------------------------------------------- COCO-format (COCO 2017, Objects365, custom)
def coco_samples(
    coco: dict, mapping: dict[str, str], cap: int, seed: int, source: str, image_path
) -> tuple[list[dict], dict]:
    """Selects images from a COCO-format annotation dict. image_path(img_dict) -> absolute path."""
    cat_names = {c["id"]: c["name"] for c in coco["categories"]}
    wanted = {cid: mapping[n.lower()] for cid, n in cat_names.items() if n.lower() in mapping}
    images = {im["id"]: im for im in coco["images"]}
    boxes: dict[int, list] = defaultdict(list)
    crowd: set[int] = set()
    for a in coco["annotations"]:
        if a["category_id"] not in wanted:
            continue
        if a.get("iscrowd"):
            crowd.add(a["image_id"])  # crowd regions cannot be counted object by object
            continue
        im = images[a["image_id"]]
        x, y, w, h = a["bbox"]
        if w <= 1 or h <= 1:
            continue
        W, H = im["width"], im["height"]
        boxes[a["image_id"]].append([wanted[a["category_id"]], x / W, y / H, (x + w) / W, (y + h) / H])
    image_classes = {str(i): {b[0] for b in bx} for i, bx in boxes.items() if i not in crowd}
    chosen = select(image_classes, cap, seed)
    samples = [
        {
            "file": str(image_path(images[int(i)])),
            "source": source,
            "boxes": boxes[int(i)],
            "url": images[int(i)].get("coco_url"),
        }
        for i in chosen
    ]
    missing = sorted(set(mapping.values()) - {b[0] for s in samples for b in s["boxes"]})
    return samples, {"images": len(samples), "missing_classes": missing}


def download_coco(cfg: dict, log=print) -> list[dict]:
    sc = cfg["sources"]["coco"]
    split = sc.get("split", "val2017")
    root = data_dir(cfg) / "raw" / "coco"
    ann_json = root / f"instances_{split}.json"
    if not ann_json.exists():
        log(f"COCO: downloading annotations (~241 MB, once) from {COCO_ANN_URL}")
        z = fetch(COCO_ANN_URL, root / "annotations_trainval2017.zip")
        with zipfile.ZipFile(z) as zf:
            ann_json.write_bytes(zf.read(f"annotations/instances_{split}.json"))
    coco = json.loads(ann_json.read_text(encoding="utf-8"))
    img_dir = root / "images" / split
    samples, info = coco_samples(
        coco,
        source_names(cfg, "coco"),
        cfg["max_per_class"],
        cfg["split"]["seed"],
        "coco",
        lambda im: img_dir / im["file_name"],
    )
    log(
        f"COCO {split}: {info['images']} images selected"
        + (f"; classes not found: {info['missing_classes']}" if info["missing_classes"] else "")
    )
    got = set(map(str, fetch_many([(s["url"], Path(s["file"])) for s in samples], log=log)))
    samples = [s for s in samples if s["file"] in got]
    write_manifest(root / f"manifest_{split}.jsonl", samples)
    return samples


def import_coco_json(cfg: dict, source: str, log=print) -> list[dict]:
    """Manual import of a COCO-format dataset (Objects365, or your own) that you downloaded yourself."""
    sc = cfg["sources"][source]
    ann, img_root = Path(sc["annotations"]), Path(sc["images"])
    if not ann.exists() or not img_root.exists():
        raise FileNotFoundError(f"{source}: set sources.{source}.annotations and .images to existing paths")
    coco = json.loads(ann.read_text(encoding="utf-8"))
    samples, info = coco_samples(
        coco,
        source_names(cfg, source),
        cfg["max_per_class"],
        cfg["split"]["seed"],
        source,
        lambda im: img_root / im["file_name"],
    )
    samples = [s for s in samples if Path(s["file"]).exists()]
    log(
        f"{source}: {len(samples)} images imported"
        + (f"; classes not found: {info['missing_classes']}" if info["missing_classes"] else "")
    )
    write_manifest(data_dir(cfg) / "raw" / source / "manifest.jsonl", samples)
    return samples


# ---------------------------------------------------------------- Open Images V7
def oi_samples(rows, mid_map: dict[str, str], cap: int, seed: int, skip_group_images: bool):
    """Selects images from Open Images box rows (dicts with ImageID, LabelName, XMin, XMax, YMin, YMax, IsGroupOf)."""
    boxes: dict[str, list] = defaultdict(list)
    group: set[str] = set()
    for r in rows:
        cls = mid_map.get(r["LabelName"])
        if cls is None:
            continue
        if r.get("IsGroupOf") == "1":
            group.add(r["ImageID"])  # one box around many objects: unusable for counting
            continue
        boxes[r["ImageID"]].append(
            [cls, float(r["XMin"]), float(r["YMin"]), float(r["XMax"]), float(r["YMax"])]
        )
    image_classes = {
        i: {b[0] for b in bx} for i, bx in boxes.items() if not (skip_group_images and i in group)
    }
    chosen = select(image_classes, cap, seed)
    return [(i, boxes[i]) for i in chosen]


def oi_class_map(cfg: dict, descriptions_csv: str) -> tuple[dict[str, str], list[str]]:
    names = source_names(cfg, "openimages")
    mid_map, found = {}, set()
    for row in csv.DictReader(io.StringIO(descriptions_csv)):
        n = row["DisplayName"].strip().lower()
        if n in names:
            mid_map[row["LabelName"]] = names[n]
            found.add(n)
    return mid_map, sorted(set(names) - found)


def download_openimages(cfg: dict, log=print) -> list[dict]:
    sc = cfg["sources"]["openimages"]
    root = data_dir(cfg) / "raw" / "openimages"
    desc = fetch(OI_CLASSES_URL, root / "class-descriptions-boxable.csv").read_text(encoding="utf-8")
    mid_map, unknown = oi_class_map(cfg, desc)
    if unknown:
        log(f"Open Images: these names are not Open Images classes and were skipped: {unknown}")
    samples = []
    for split in sc.get("splits", ["validation"]):
        if split == "train" and not sc.get("allow_large_annotations"):
            log("Open Images: skipping 'train' (2.3 GB annotation file) - set allow_large_annotations: true")
            continue
        log(f"Open Images {split}: downloading box annotations (once)")
        csv_path = fetch(OI_BOX_URLS[split], root / f"{split}-annotations-bbox.csv")
        with open(csv_path, encoding="utf-8") as f:
            chosen = oi_samples(
                csv.DictReader(f),
                mid_map,
                cfg["max_per_class"],
                cfg["split"]["seed"],
                sc.get("skip_group_images", True),
            )
        img_dir = root / "images" / split
        log(f"Open Images {split}: {len(chosen)} images selected")
        items = [(OI_IMAGE_URL.format(split=split, image_id=i), img_dir / f"{i}.jpg") for i, _ in chosen]
        got = set(map(str, fetch_many(items, log=log)))
        samples += [
            {"file": str(img_dir / f"{i}.jpg"), "source": "openimages", "boxes": bx}
            for i, bx in chosen
            if str(img_dir / f"{i}.jpg") in got
        ]
    write_manifest(root / "manifest.jsonl", samples)
    return samples


# ---------------------------------------------------------------- an existing YOLO dataset
def label_for(img: Path) -> Path:
    """YOLO convention: .../images/<split>/x.jpg <-> .../labels/<split>/x.txt (also train/images <-> train/labels)."""
    parts = list(img.parts)
    for i in range(len(parts) - 2, -1, -1):
        if parts[i] == "images":
            parts[i] = "labels"
            return Path(*parts).with_suffix(".txt")
    return img.with_suffix(".txt")


def import_yolo(cfg: dict, log=print) -> list[dict]:
    import yaml

    sc = cfg["sources"]["local"]
    yml = Path(sc["path"])
    if yml.is_dir():
        yml = yml / "data.yaml"
    if not yml.exists():
        raise FileNotFoundError("local: set sources.local.path to a YOLO dataset folder or its data.yaml")
    d = yaml.safe_load(yml.read_text(encoding="utf-8"))
    names = d["names"]
    names = names if isinstance(names, dict) else dict(enumerate(names))
    mapping = source_names(cfg, "local")
    root = Path(d.get("path") or yml.parent)
    root = root if root.is_absolute() else yml.parent / root
    image_classes, boxes = {}, {}
    for key in ("train", "val", "test"):
        if not d.get(key):
            continue
        img_dir = root / d[key]
        for img in sorted(img_dir.rglob("*")):
            if img.suffix.lower() not in {".jpg", ".jpeg", ".png"}:
                continue
            lbl = label_for(img)
            if not lbl.exists():
                continue
            bx = []
            for line in lbl.read_text().split("\n"):
                parts = line.split()
                if len(parts) != 5:
                    continue
                cls = mapping.get(str(names.get(int(parts[0]), "")).lower())
                if cls is None:
                    continue
                cx, cy, w, h = map(float, parts[1:])
                bx.append([cls, cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2])
            if bx:
                boxes[str(img)] = bx
                image_classes[str(img)] = {b[0] for b in bx}
    chosen = select(image_classes, cfg["max_per_class"], cfg["split"]["seed"])
    samples = [{"file": f, "source": "local", "boxes": boxes[f]} for f in chosen]
    log(f"local: {len(samples)} images imported from {yml}")
    write_manifest(data_dir(cfg) / "raw" / "local" / "manifest.jsonl", samples)
    return samples


def download_all(cfg: dict, log=print) -> dict[str, int]:
    from . import app_source

    done = {}
    src = cfg["sources"]
    if src.get("app", {}).get("enabled"):  # first: it may add classes the other sources then download
        done["app"] = len(app_source.import_app(cfg, log))
    if src["coco"].get("enabled"):
        done["coco"] = len(download_coco(cfg, log))
    if src["openimages"].get("enabled"):
        done["openimages"] = len(download_openimages(cfg, log))
    if src["objects365"].get("enabled"):
        done["objects365"] = len(import_coco_json(cfg, "objects365", log))
    if src["local"].get("enabled"):
        fmt = src["local"].get("format", "yolo")
        done["local"] = len(import_yolo(cfg, log) if fmt == "yolo" else import_coco_json(cfg, "local", log))
    return done


def manifests(cfg: dict) -> list[dict]:
    from . import app_source

    root = data_dir(cfg) / "raw"
    out = []
    if cfg["sources"].get("app", {}).get("enabled"):
        app_source.extend_classes(cfg)  # classes found in the app are part of the dataset
        out += app_source.manifest(cfg)
    if cfg["sources"]["coco"].get("enabled"):
        out += read_manifest(
            root / "coco" / f"manifest_{cfg['sources']['coco'].get('split', 'val2017')}.jsonl"
        )
    for s in ("openimages", "objects365", "local"):
        if cfg["sources"][s].get("enabled"):
            out += read_manifest(root / s / "manifest.jsonl")
    return out
