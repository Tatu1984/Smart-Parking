import cv2
import numpy as np
from fastapi.testclient import TestClient

from app import create_app

KEY = "test-key"


def fake_reader(frame):
    assert frame.ndim == 3
    return [
        {"text": "MH12AB1234", "confidence": 0.6, "box": {"x1": 1, "y1": 2, "x2": 3, "y2": 4}},
        {"text": "KA01AB1234", "confidence": 0.9, "box": {"x1": 5, "y1": 6, "x2": 7, "y2": 8}},
    ]


def png_bytes():
    ok, buf = cv2.imencode(".png", np.zeros((20, 40, 3), dtype=np.uint8))
    assert ok
    return buf.tobytes()


client = TestClient(create_app(reader=fake_reader, api_key=KEY))
auth = {"Authorization": f"Bearer {KEY}"}


def test_health_ok():
    r = client.get("/health")
    assert r.status_code == 200
    assert r.json() == {"ok": True}


def test_read_requires_key():
    files = {"image": ("p.png", png_bytes(), "image/png")}
    assert client.post("/read", files=files).status_code == 401
    assert client.post("/read", files=files, headers={"Authorization": "Bearer wrong"}).status_code == 401


def test_read_sorts_by_confidence():
    r = client.post("/read", files={"image": ("p.png", png_bytes(), "image/png")}, headers=auth)
    assert r.status_code == 200
    plates = r.json()["plates"]
    assert [p["text"] for p in plates] == ["KA01AB1234", "MH12AB1234"]
    assert plates[0]["confidence"] == 0.9
    assert plates[0]["box"] == {"x1": 5, "y1": 6, "x2": 7, "y2": 8}


def test_read_rejects_non_image():
    r = client.post("/read", files={"image": ("p.png", b"nope", "image/png")}, headers=auth)
    assert r.status_code == 400
