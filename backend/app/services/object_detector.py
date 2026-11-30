import threading
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from ..config import DEFAULT_MODEL


@dataclass
class Detection:
    category: str  # YOLO class name
    confidence: float
    bbox: tuple[float, float, float, float]


class ModelLoadError(RuntimeError):
    pass


class ObjectDetector:
    """YOLO wrapper, independent of the inventory module.

    The weights file can be changed (YOLO_MODEL_PATH or in Settings). If the given path
    does not exist, the default COCO model (yolo11n.pt) is used and this is recorded.
    If the model cannot be loaded, ModelLoadError is raised - results are never fabricated.
    """

    def __init__(self, weights_path: str):
        self.weights_path = weights_path
        self.model = None
        self.model_version = weights_path
        self.load_error: str | None = None
        self.used_fallback = False
        self._lock = threading.Lock()  # one inference at a time

    @staticmethod
    def resolve(weights: str) -> tuple[str, bool]:
        """(actual path, whether the default model was used instead of a missing file)."""
        looks_like_path = any(s in weights for s in ("/", "\\"))
        if looks_like_path and not Path(weights).exists():
            return DEFAULT_MODEL, True
        return weights, False

    @property
    def is_custom(self) -> bool:
        return self.model_version != DEFAULT_MODEL and not self.used_fallback

    def set_weights(self, weights: str):
        with self._lock:
            if weights != self.weights_path:
                self.weights_path, self.model, self.load_error = weights, None, None

    def _load(self):
        from ultralytics import YOLO  # imported here so that tests do not need PyTorch
        real, self.used_fallback = self.resolve(self.weights_path)
        try:
            self.model = YOLO(real)
        except Exception as e:
            self.model = None
            self.load_error = f"Failed to load the AI model '{real}': {e}"
            raise ModelLoadError(self.load_error) from e
        self.model_version, self.load_error = real, None

    def ensure_loaded(self):
        with self._lock:
            if self.model is None:
                self._load()

    def detect(self, img: np.ndarray, floor_conf: float = 0.1) -> list[Detection]:
        with self._lock:
            if self.model is None:
                self._load()
            result = self.model.predict(img, conf=floor_conf, verbose=False)[0]
        names = result.names
        return [
            Detection(names[int(b.cls)], float(b.conf), tuple(float(v) for v in b.xyxy[0].tolist()))
            for b in result.boxes
        ]
