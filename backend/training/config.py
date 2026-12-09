"""Training configuration: YAML file + environment variable overrides.

Environment variables (all optional) override the YAML values:

  TRAIN_NAME, TRAIN_DATA_DIR, TRAIN_MAX_PER_CLASS, TRAIN_SEED,
  TRAIN_MODEL, TRAIN_EPOCHS, TRAIN_IMGSZ, TRAIN_BATCH, TRAIN_DEVICE, TRAIN_PATIENCE, TRAIN_WORKERS
"""

import copy
import os
from pathlib import Path

import yaml

BACKEND_DIR = Path(__file__).resolve().parent.parent

DEFAULTS: dict = {
    "name": "general",
    "data_dir": "training_data",
    "max_per_class": 100,
    "classes": {},
    "sources": {
        "coco": {"enabled": False, "split": "val2017"},
        "openimages": {
            "enabled": False,
            "splits": ["validation"],
            "allow_large_annotations": False,
            "skip_group_images": True,
        },
        "objects365": {"enabled": False, "annotations": "", "images": ""},
        "local": {"enabled": False, "format": "yolo", "path": "", "images": ""},
        # what the organizations taught the app (confirmed recognitions + 'Teach a new item' photos)
        "app": {"enabled": False, "organizations": [], "add_new_classes": True, "mix_coco": True},
    },
    "split": {"val": 0.15, "test": 0.1, "seed": 42},
    "train": {
        "model": "yolo11s.pt",
        "epochs": 60,
        "imgsz": 640,
        "batch": 16,
        "patience": 15,
        "save_period": 10,
        "device": "auto",
        "workers": 2,
        "args": {},
    },
    "export": {"formats": [], "install": True},
}

ENV = {
    "TRAIN_NAME": (("name",), str),
    "TRAIN_DATA_DIR": (("data_dir",), str),
    "TRAIN_MAX_PER_CLASS": (("max_per_class",), int),
    "TRAIN_SEED": (("split", "seed"), int),
    "TRAIN_MODEL": (("train", "model"), str),
    "TRAIN_EPOCHS": (("train", "epochs"), int),
    "TRAIN_IMGSZ": (("train", "imgsz"), int),
    "TRAIN_BATCH": (("train", "batch"), int),
    "TRAIN_DEVICE": (("train", "device"), str),
    "TRAIN_PATIENCE": (("train", "patience"), int),
    "TRAIN_WORKERS": (("train", "workers"), int),
}

SOURCES = ("app", "coco", "openimages", "objects365", "local")


class ConfigError(ValueError):
    pass


def _merge(base: dict, over: dict) -> dict:
    out = copy.deepcopy(base)
    for k, v in (over or {}).items():
        out[k] = _merge(out[k], v) if isinstance(v, dict) and isinstance(out.get(k), dict) else v
    return out


def load(path: str | Path | None = None, env: dict | None = None) -> dict:
    env = os.environ if env is None else env
    cfg = copy.deepcopy(DEFAULTS)
    if path:
        p = Path(path)
        if not p.exists():
            raise ConfigError(f"Config file not found: {p}")
        cfg = _merge(cfg, yaml.safe_load(p.read_text(encoding="utf-8")) or {})
    for var, (keys, cast) in ENV.items():
        if env.get(var):
            node = cfg
            for k in keys[:-1]:
                node = node[k]
            node[keys[-1]] = cast(env[var])
    validate_config(cfg)
    return cfg


def validate_config(cfg: dict):
    classes = cfg.get("classes") or {}
    enabled = [s for s in SOURCES if cfg["sources"].get(s, {}).get("enabled")]
    learns_classes = "app" in enabled and cfg["sources"]["app"].get("add_new_classes", True)
    if not classes and not learns_classes:
        raise ConfigError("No classes configured - list the object classes to train under 'classes:'")
    if not enabled:
        raise ConfigError(
            "No data source enabled - enable coco, openimages, objects365 or local under 'sources:'"
        )
    for name, names in classes.items():
        if learns_classes and isinstance(names, dict):
            continue  # app classes are matched by name
        if not isinstance(names, dict) or not any(names.get(s) for s in enabled):
            raise ConfigError(f"Class '{name}' has no source names for the enabled sources {enabled}")
    if cfg["max_per_class"] < 1:
        raise ConfigError("max_per_class must be at least 1")
    sp = cfg["split"]
    if not (0 <= sp["val"] < 1 and 0 <= sp["test"] < 1 and sp["val"] + sp["test"] < 0.9):
        raise ConfigError("split.val and split.test must be fractions that leave enough training data")


def source_names(cfg: dict, source: str) -> dict[str, str]:
    """Source class name (lower case) -> unified class name, for one source."""
    out = {}
    for unified, names in cfg["classes"].items():
        for n in names.get(source) or []:
            out[str(n).strip().lower()] = unified
    return out


def data_dir(cfg: dict) -> Path:
    p = Path(cfg["data_dir"])
    return p if p.is_absolute() else BACKEND_DIR / p
