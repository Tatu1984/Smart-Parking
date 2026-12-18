# SParking plate reader

Reads number plates from images with [fast-alpr](https://github.com/ankandrew/fast-alpr):
a pretrained YOLOv9 plate detector (`yolo-v9-t-384-license-plate-end2end`) and a
text reader (`cct-xs-v2-global-model`), both ONNX on CPU. No training needed.

## API

- `GET /health` → `{"ok": true}`
- `POST /read` with multipart field `image` and header `Authorization: Bearer $ALPR_API_KEY`
  → `{"plates": [{"text", "confidence", "box": {"x1","y1","x2","y2"}}]}`, best first.
  401 without the key, 400 if the file is not an image.

## Run

```bash
docker build -t sparking-alpr .
docker run -d --name sparking-alpr --restart unless-stopped \
  -p 127.0.0.1:8090:8090 -e ALPR_API_KEY=... sparking-alpr
```

## Test

```bash
python3.12 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt
.venv/bin/python -m pytest -q
```
