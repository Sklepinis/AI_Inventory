"""Offline tests of the general-purpose training pipeline (no network, no GPU)."""
from pathlib import Path

import pytest
from PIL import Image

from training import build, sources
from training.config import ConfigError, load, source_names
from training.validate import validate

CONFIGS = Path(__file__).resolve().parent.parent / "training" / "configs"


def cfg_for(tmp_path, **over):
    cfg = load(CONFIGS / "quick.yaml", env={"TRAIN_DATA_DIR": str(tmp_path)})
    cfg.update(over)
    return cfg


def test_config_yaml_and_env_overrides(tmp_path):
    cfg = load(CONFIGS / "quick.yaml", env={"TRAIN_EPOCHS": "7", "TRAIN_MAX_PER_CLASS": "5", "TRAIN_DEVICE": "cpu"})
    assert cfg["train"]["epochs"] == 7 and cfg["max_per_class"] == 5 and cfg["train"]["device"] == "cpu"
    assert cfg["sources"]["coco"]["enabled"] is False  # defaults merged under the YAML
    general = load(CONFIGS / "general.yaml", env={})
    assert len(general["classes"]) >= 30 and general["sources"]["coco"]["enabled"]
    assert source_names(general, "coco")["cell phone"] == "mobile phone"
    assert source_names(general, "openimages")["mug"] == "cup"  # case-insensitive mapping

    bad = tmp_path / "bad.yaml"
    bad.write_text("classes: {}\nsources: {openimages: {enabled: true}}\n")
    with pytest.raises(ConfigError, match="No classes"):
        load(bad, env={})
    bad.write_text("classes: {cup: {coco: [cup]}}\nsources: {openimages: {enabled: true}}\n")
    with pytest.raises(ConfigError, match="no source names"):
        load(bad, env={})
    bad.write_text("classes: {cup: {coco: [cup]}}\n")
    with pytest.raises(ConfigError, match="No data source"):
        load(bad, env={})


def test_select_caps_images_per_class_rarest_first():
    image_classes = {f"a{i}": {"common"} for i in range(50)}
    image_classes.update({"r1": {"rare", "common"}, "r2": {"rare"}})
    chosen = sources.select(image_classes, cap=5, seed=1)
    assert {"r1", "r2"} <= set(chosen)  # every rare image is used
    counts = {"common": sum("common" in image_classes[i] for i in chosen)}
    assert counts["common"] == 5 and len(chosen) == 6  # r1 also counts towards "common"


def test_coco_samples_normalise_and_skip_crowds():
    coco = {
        "categories": [{"id": 1, "name": "cell phone"}, {"id": 2, "name": "cup"}, {"id": 3, "name": "giraffe"}],
        "images": [{"id": 10, "file_name": "a.jpg", "width": 200, "height": 100, "coco_url": "u"},
                   {"id": 11, "file_name": "b.jpg", "width": 100, "height": 100},
                   {"id": 12, "file_name": "c.jpg", "width": 100, "height": 100}],
        "annotations": [
            {"image_id": 10, "category_id": 1, "bbox": [20, 10, 40, 50]},
            {"image_id": 10, "category_id": 3, "bbox": [0, 0, 10, 10]},      # not a configured class
            {"image_id": 11, "category_id": 2, "bbox": [0, 0, 50, 50]},
            {"image_id": 12, "category_id": 2, "bbox": [0, 0, 50, 50]},
            {"image_id": 12, "category_id": 2, "bbox": [0, 0, 90, 90], "iscrowd": 1},  # crowd -> image dropped
        ]}
    mapping = {"cell phone": "mobile phone", "cup": "cup", "bottle": "bottle"}
    samples, info = sources.coco_samples(coco, mapping, 10, 0, "coco", lambda im: Path("/img") / im["file_name"])
    by_file = {Path(s["file"]).name: s for s in samples}
    assert set(by_file) == {"a.jpg", "b.jpg"}
    assert by_file["a.jpg"]["boxes"] == [["mobile phone", 0.1, 0.1, 0.3, 0.6]]
    assert info["missing_classes"] == ["bottle"]


def test_openimages_rows_and_class_map():
    cfg = {"classes": {"cup": {"openimages": ["Coffee cup", "mug"]}, "bottle": {"openimages": ["Bottle"]},
                       "unicorn": {"openimages": ["Unicorn"]}}}
    desc = "LabelName,DisplayName\n/m/01,Coffee cup\n/m/02,Mug\n/m/03,Bottle\n/m/04,Dog\n"
    mid_map, unknown = sources.oi_class_map(cfg, desc)
    assert mid_map == {"/m/01": "cup", "/m/02": "cup", "/m/03": "bottle"} and unknown == ["unicorn"]
    rows = [
        {"ImageID": "i1", "LabelName": "/m/02", "XMin": "0.1", "XMax": "0.4", "YMin": "0.2", "YMax": "0.5", "IsGroupOf": "0"},
        {"ImageID": "i1", "LabelName": "/m/04", "XMin": "0", "XMax": "1", "YMin": "0", "YMax": "1", "IsGroupOf": "0"},
        {"ImageID": "i2", "LabelName": "/m/03", "XMin": "0", "XMax": "1", "YMin": "0", "YMax": "1", "IsGroupOf": "1"},
        {"ImageID": "i2", "LabelName": "/m/03", "XMin": "0", "XMax": ".5", "YMin": "0", "YMax": ".5", "IsGroupOf": "0"},
    ]
    chosen = dict(sources.oi_samples(rows, mid_map, 10, 0, skip_group_images=True))
    assert chosen == {"i1": [["cup", 0.1, 0.2, 0.4, 0.5]]}  # i2 has a group box -> not countable
    assert "i2" in dict(sources.oi_samples(rows, mid_map, 10, 0, skip_group_images=False))


def _images(tmp_path, n, classes):
    out = []
    for i in range(n):
        p = tmp_path / "src" / f"img{i}.jpg"
        p.parent.mkdir(parents=True, exist_ok=True)
        Image.new("RGB", (64, 48), (i * 9 % 255, 80, 120)).save(p)
        c = classes[i % len(classes)]
        out.append({"file": str(p), "source": "test", "boxes": [[c, 0.1, 0.1, 0.5, 0.6], [c, 0.6, 0.2, 1.2, 0.9]]})
    return out


def test_build_split_and_validate(tmp_path):
    cfg = cfg_for(tmp_path)
    samples = _images(tmp_path, 20, ["mobile phone", "bottle", "cup"])
    out = build.build(cfg, samples + samples[:3], log=lambda *_: None)  # duplicates are merged
    data = (out / "data.yaml").read_text()
    assert "0: mobile phone" in data and "2: cup" in data and "test: images/test" in data
    counts = {s: len(list((out / "images" / s).glob("*"))) for s in ("train", "val", "test")}
    assert sum(counts.values()) == 20 and counts["val"] >= 3 and counts["test"] >= 1
    label = next((out / "labels" / "train").glob("*.txt")).read_text().split("\n")[1]
    cls, cx, cy, w, h = label.split()
    assert float(cx) + float(w) / 2 <= 1.0  # the box running off the image was clipped
    res = validate(out, min_per_class=1)
    assert res["errors"] == []
    assert {"mobile phone", "bottle", "cup"} <= set(res["counts"]["val"])  # every class can be measured

    bad = next((out / "labels" / "train").glob("*.txt"))
    bad.write_text("7 0.5 0.5 0.2 0.2\n0 1.5 0.5 0.2 0.2\nnonsense\n")
    (out / "images" / "val" / "broken.jpg").write_bytes(b"not an image")
    errors = " | ".join(validate(out, min_per_class=1)["errors"])
    assert "class id 7" in errors and "outside the image" in errors and "malformed" in errors
    assert "unreadable image broken.jpg" in errors


def test_import_existing_yolo_dataset(tmp_path):
    root = tmp_path / "mydata"
    for split in ("train", "valid"):
        (root / split / "images").mkdir(parents=True)
        (root / split / "labels").mkdir(parents=True)
        Image.new("RGB", (32, 32)).save(root / split / "images" / "x.jpg")
        (root / split / "labels" / "x.txt").write_text("0 0.5 0.5 0.4 0.4\n1 0.2 0.2 0.1 0.1\n")
    (root / "data.yaml").write_text("train: train/images\nval: valid/images\nnames: [Phone, Banana]\n")
    cfg = cfg_for(tmp_path)
    cfg["classes"] = {"mobile phone": {"local": ["phone"]}}
    cfg["sources"]["local"] = {"enabled": True, "format": "yolo", "path": str(root)}
    samples = sources.import_yolo(cfg, log=lambda *_: None)
    assert len(samples) == 2 and all(s["boxes"] == [["mobile phone", 0.3, 0.3, 0.7, 0.7]] for s in samples)
    assert sources.label_for(Path("a/images/train/x.jpg")) == Path("a/labels/train/x.txt")
    assert sources.label_for(Path("a/train/images/x.jpg")) == Path("a/train/labels/x.txt")
