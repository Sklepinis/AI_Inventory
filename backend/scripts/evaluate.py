"""AI model evaluation: counting error, runtime and mAP.

Usage (from the backend/ directory):

  # 1) Counting accuracy and speed.
  python -m scripts.evaluate counts --images testdata/ --labels testdata/labels.csv \
        --weights yolo11n.pt --conf 0.5

  labels.csv columns:  filename,class,count   (class = YOLO class name;
  classes present in the photo but missing from the file are treated as having 0 objects,
  so they are counted as false detections if the model finds them).

  # 2) mAP@0.5 on a YOLO dataset (data.yaml with a val split):
  python -m scripts.evaluate map --data dataset/data.yaml --weights runs/detect/train/weights/best.pt
"""
import argparse
import csv
import statistics
import time
from collections import defaultdict
from pathlib import Path

import cv2

from app.services.object_detector import ObjectDetector

NFR_COUNT_ERR = 0.05   # mean relative counting error <= 5 %
NFR_MAP = 0.85         # mAP@0.5 ≥ 0.85
NFR_LATENCY_S = 3.0    # 1920x1080 image on CPU <= 3 s


def run_counts(a):
    truth: dict[str, dict[str, int]] = defaultdict(dict)
    with open(a.labels, encoding="utf-8-sig", newline="") as f:
        for r in csv.DictReader(f):
            truth[r["filename"]][r["class"]] = int(r["count"])

    det = ObjectDetector(a.weights)
    det.load()
    det.detect(cv2.imread(str(Path(a.images) / next(iter(truth)))))  # warm-up

    rel_errs, abs_errs, times, rows = [], [], [], []
    for fname, classes in truth.items():
        img = cv2.imread(str(Path(a.images) / fname))
        if img is None:
            print(f"! could not read {fname}")
            continue
        t0 = time.perf_counter()
        dets = det.detect(img)
        times.append(time.perf_counter() - t0)
        pred: dict[str, int] = defaultdict(int)
        for d in dets:
            if d.confidence >= a.conf:
                pred[d.category] += 1
        for cls in set(classes) | set(pred):
            gt, p = classes.get(cls, 0), pred.get(cls, 0)
            abs_errs.append(abs(p - gt))
            if gt > 0:
                rel_errs.append(abs(p - gt) / gt)
            rows.append((fname, cls, gt, p))

    print(f"{'file':<24}{'class':<14}{'truth':>6}{'found':>7}")
    for r in rows:
        print(f"{r[0]:<24}{r[1]:<14}{r[2]:>6}{r[3]:>7}{'' if r[2] == r[3] else '  ←'}")
    mre = statistics.mean(rel_errs) if rel_errs else float("nan")
    exact = sum(r[2] == r[3] for r in rows) / max(len(rows), 1)
    print(f"\nImages: {len(times)}   Confidence threshold: {a.conf}")
    print(f"Mean relative counting error: {mre:.1%}  (target <= {NFR_COUNT_ERR:.0%})  "
          f"{'✔' if mre <= NFR_COUNT_ERR else '✘'}")
    print(f"Mean absolute error: {statistics.mean(abs_errs):.2f}   Exact counts: {exact:.1%}")
    print(f"Runtime: mean {statistics.mean(times):.2f} s, max {max(times):.2f} s  "
          f"(target <= {NFR_LATENCY_S} s)  {'✔' if max(times) <= NFR_LATENCY_S else '✘'}")


def run_map(a):
    from ultralytics import YOLO
    m = YOLO(a.weights).val(data=a.data, iou=0.5, verbose=False)
    print(f"\nmAP@0.5 = {m.box.map50:.3f}  (tikslas ≥ {NFR_MAP})  {'✔' if m.box.map50 >= NFR_MAP else '✘'}")
    print(f"mAP@0.5:0.95 = {m.box.map:.3f}   precision = {m.box.mp:.3f}   recall = {m.box.mr:.3f}")


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    c = sub.add_parser("counts")
    c.add_argument("--images", required=True)
    c.add_argument("--labels", required=True)
    c.add_argument("--weights", default="yolo11n.pt")
    c.add_argument("--conf", type=float, default=0.5)
    c.set_defaults(fn=run_counts)
    m = sub.add_parser("map")
    m.add_argument("--data", required=True)
    m.add_argument("--weights", default="yolo11n.pt")
    m.set_defaults(fn=run_map)
    args = ap.parse_args()
    args.fn(args)
