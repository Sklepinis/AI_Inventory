import io
import uuid
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, UnidentifiedImageError

from ..config import settings


class ImageError(ValueError):
    pass


class ImageService:
    """Image validation, preparation and storage."""

    allowed_formats = {"JPEG", "PNG"}

    def __init__(self, max_size_mb: int | None = None):
        self.max_size_mb = max_size_mb or settings.max_upload_mb
        Path(settings.upload_dir).mkdir(parents=True, exist_ok=True)

    def validate(self, data: bytes) -> Image.Image:
        if not data:
            raise ImageError("The file is empty")
        if len(data) > self.max_size_mb * 1024 * 1024:
            raise ImageError(f"The file is larger than {self.max_size_mb} MB")
        try:
            Image.open(io.BytesIO(data)).verify()
            img = Image.open(io.BytesIO(data))  # verify() makes the object unusable
            fmt = img.format
            img.load()
        except (UnidentifiedImageError, OSError, SyntaxError):
            raise ImageError("The file is corrupted or is not an image")
        if fmt not in self.allowed_formats:
            raise ImageError("Only JPG and PNG formats are supported")
        return img

    def preprocess(self, img: Image.Image, max_px: int) -> np.ndarray:
        """Downscales to the allowed size; returns a BGR array (OpenCV)."""
        arr = cv2.cvtColor(np.array(img.convert("RGB")), cv2.COLOR_RGB2BGR)
        h, w = arr.shape[:2]
        scale = max_px / max(h, w)
        if scale < 1:
            arr = cv2.resize(arr, (int(w * scale), int(h * scale)), interpolation=cv2.INTER_AREA)
        return arr

    def square(self, img: Image.Image, size: int) -> np.ndarray:
        """Centred square crop for the profile photo."""
        w, h = img.size
        s = min(w, h)
        img = img.convert("RGB").crop(((w - s) // 2, (h - s) // 2, (w + s) // 2, (h + s) // 2))
        img = img.resize((size, size), Image.LANCZOS)
        return cv2.cvtColor(np.array(img), cv2.COLOR_RGB2BGR)

    def save(self, arr: np.ndarray) -> str:
        path = Path(settings.upload_dir) / f"{uuid.uuid4().hex}.jpg"
        cv2.imwrite(str(path), arr, [cv2.IMWRITE_JPEG_QUALITY, 90])
        return path.name
