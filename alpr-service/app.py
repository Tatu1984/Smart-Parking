"""SParking plate reader: a small HTTP wrapper around fast-alpr.

POST /read takes a multipart `image` and returns the plates found, best first.
Requests must carry `Authorization: Bearer <ALPR_API_KEY>`.
"""

import hmac
import os
from typing import Callable

import cv2
import numpy as np
from fastapi import FastAPI, File, Header, HTTPException, UploadFile

DETECTOR_MODEL = "yolo-v9-t-384-license-plate-end2end"
OCR_MODEL = "cct-xs-v2-global-model"

Reader = Callable[[np.ndarray], list[dict]]


def create_app(reader: Reader, api_key: str) -> FastAPI:
    app = FastAPI(title="SParking plate reader")

    def check_key(authorization: str | None) -> None:
        expected = f"Bearer {api_key}"
        if not api_key or not authorization or not hmac.compare_digest(authorization, expected):
            raise HTTPException(status_code=401, detail="Unauthorized")

    @app.get("/health")
    def health() -> dict:
        return {"ok": True}

    @app.post("/read")
    async def read(image: UploadFile = File(...), authorization: str | None = Header(default=None)) -> dict:
        check_key(authorization)
        data = await image.read()
        frame = cv2.imdecode(np.frombuffer(data, dtype=np.uint8), cv2.IMREAD_COLOR)
        if frame is None:
            raise HTTPException(status_code=400, detail="Not a readable image")
        plates = sorted(reader(frame), key=lambda p: p["confidence"], reverse=True)
        return {"plates": plates}

    return app


def fast_alpr_reader() -> Reader:
    """Build the real reader. Models download on first use and are cached."""
    from fast_alpr import ALPR

    alpr = ALPR(detector_model=DETECTOR_MODEL, ocr_model=OCR_MODEL)

    def read(frame: np.ndarray) -> list[dict]:
        out = []
        for result in alpr.predict(frame):
            if result.ocr is None or not result.ocr.text:
                continue
            box = result.detection.bounding_box
            conf = result.ocr.confidence
            if isinstance(conf, list):  # per-character confidences in some versions
                conf = float(np.mean(conf)) if conf else 0.0
            out.append({
                "text": result.ocr.text,
                "confidence": round(float(conf), 4),
                "box": {"x1": int(box.x1), "y1": int(box.y1), "x2": int(box.x2), "y2": int(box.y2)},
            })
        return out

    return read


def _lazy_app() -> FastAPI:
    reader_holder: dict = {}

    def reader(frame: np.ndarray) -> list[dict]:
        if "r" not in reader_holder:
            reader_holder["r"] = fast_alpr_reader()
        return reader_holder["r"](frame)

    return create_app(reader=reader, api_key=os.environ.get("ALPR_API_KEY", ""))


app = _lazy_app()
