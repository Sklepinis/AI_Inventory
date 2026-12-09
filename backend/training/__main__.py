"""General-purpose object detection training pipeline.

  python -m training <step> --config training/configs/general.yaml

Steps:
  classes   search the class names a source offers (e.g. --source openimages --search phone)
  download  download/import the selected classes (capped per class - no full-dataset downloads)
  prepare   merge sources, map class names, split train/val/test, write a YOLO dataset
  validate  check images and labels
  train     transfer learning from pretrained weights (checkpoints every save_period epochs; --resume)
  evaluate  metrics on the test split, saved as JSON
  export    install the model into backend/models (+ optional ONNX etc.)
  all       download -> prepare -> validate -> train -> evaluate -> export
  compare   score models side by side on held-out Open Images test images
            (e.g. --weights models/general-everyday.pt --weights yolo11m.pt)
"""

import argparse
import sys

from . import build, compare, run, sources
from .config import ConfigError, load
from .validate import report, validate


def cmd_classes(args):
    import csv
    import io

    from ultralytics import YOLO

    q = (args.search or "").lower()
    if args.source == "openimages":
        cfg = {"data_dir": "training_data"}
        from .config import data_dir

        p = sources.fetch(
            sources.OI_CLASSES_URL, data_dir(cfg) / "raw" / "openimages" / "class-descriptions-boxable.csv"
        )
        names = [r["DisplayName"] for r in csv.DictReader(io.StringIO(p.read_text(encoding="utf-8")))]
    else:  # COCO class names come with the pretrained COCO model
        names = list(YOLO("yolo11n.pt").names.values())
    hits = sorted(n for n in names if q in n.lower())
    print(f"{len(hits)} of {len(names)} {args.source} classes" + (f" matching '{q}'" if q else "") + ":")
    print(", ".join(hits))


def main(argv=None):
    ap = argparse.ArgumentParser(
        prog="python -m training", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    ap.add_argument(
        "step",
        choices=[
            "classes",
            "download",
            "prepare",
            "validate",
            "train",
            "evaluate",
            "export",
            "all",
            "compare",
        ],
    )
    ap.add_argument("--config", default="training/configs/general.yaml")
    ap.add_argument("--resume", action="store_true", help="continue an interrupted training run")
    ap.add_argument(
        "--source", default="openimages", choices=["openimages", "coco"], help="for the 'classes' step"
    )
    ap.add_argument("--search", help="for the 'classes' step")
    ap.add_argument("--weights", action="append", help="for the 'compare' step (repeat for each model)")
    args = ap.parse_args(argv)

    if args.step == "classes":
        return cmd_classes(args)
    if args.step == "compare" and not args.weights:
        print("compare needs at least one --weights")
        return 2
    try:
        cfg = load(args.config)
    except ConfigError as e:
        print(f"Config error: {e}")
        return 2
    from . import app_source

    app_source.extend_classes(cfg)  # classes learned from the app in an earlier download step
    print(
        f"== {args.step}: {cfg['name']} ({len(cfg['classes'])} classes, max {cfg['max_per_class']} images/class)"
    )
    steps = (
        ["download", "prepare", "validate", "train", "evaluate", "export"]
        if args.step == "all"
        else [args.step]
    )
    if args.step == "compare":
        compare.compare(cfg, args.weights)
        return 0
    for step in steps:
        if step == "download":
            print("Downloaded:", sources.download_all(cfg))
        elif step == "prepare":
            build.build(cfg, sources.manifests(cfg))
        elif step == "validate":
            if not report(validate(build.dataset_dir(cfg))):
                return 1
        elif step == "train":
            run.train(cfg, resume=args.resume)
        elif step == "evaluate":
            run.evaluate(cfg)
        elif step == "export":
            run.export(cfg)
    return 0


if __name__ == "__main__":
    sys.exit(main())
