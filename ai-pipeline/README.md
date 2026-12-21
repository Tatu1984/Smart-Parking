# SParking vehicle detection

Watches camera streams with YOLOv8, follows each car, motorcycle, bus or truck,
and sends one `VEHICLE_DETECTED` event per vehicle to the SParking web app.
It runs on a PC that can reach the cameras; the web app can be local or on Vercel.

## Run

```bash
python3.12 -m venv .venv && .venv/bin/pip install -r requirements.txt

export DETECTION_API_KEY=...            # same value as in the web app
export API_ENDPOINT=http://localhost:3000/api/realtime/detection
export CAMERA_URLS='rtsp://user:pass@192.168.1.10:554/stream'   # comma-separated
export CAMERA_IDS=<camera id>           # same order; ids of cameras in SParking
export PARKING_LOT_ID=<lot id>
export OPENCV_FFMPEG_CAPTURE_OPTIONS='rtsp_transport;tcp'
.venv/bin/python run.py
```

For the hosted site, only two values change: `API_ENDPOINT=https://<site>/api/realtime/detection`
and that site's own `DETECTION_API_KEY` and camera ids.

`401` in the log means the key does not match. Events are kept and retried while
the web app is unreachable.

## Not working yet

Slot occupancy from cameras: slots have no detection areas set, and the pipeline
cannot read the slot list from the web app.

## Test

```bash
python -m unittest discover -s tests -t .
```
