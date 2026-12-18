# ANPR Gate Demo Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An operator screen that runs a full parking session from plate images: read plate → allocate slot → live timer → read plate at exit → bill → payment → receipt.

**Architecture:** A Python plate-reader service (fast-alpr: YOLOv9 detector + fast-plate-ocr) runs in Docker on the operator's Mac behind a Cloudflare quick tunnel. The Next.js app on Vercel calls it from new `/api/gate-demo/*` routes, which reuse entry/exit/fee rules extracted from the Tokens API into `src/lib/parking/`. A new dashboard page drives the flow.

**Tech Stack:** Python 3.11, FastAPI, fast-alpr, pytest · Next.js App Router, Prisma (Neon Postgres), Vitest, Tailwind, `qrcode` (already a dependency).

**Spec:** `docs/superpowers/specs/2026-12-18-anpr-gate-demo-design.md`

## Global Constraints

- Models: detector `yolo-v9-t-384-license-plate-end2end`, OCR `cct-xs-v1-global-model`.
- Reader auth: `Authorization: Bearer <ALPR_API_KEY>`; Vercel env `ALPR_URL`, `ALPR_API_KEY`.
- Gate API roles: ADMIN, SUPER_ADMIN, OPERATOR.
- Plate normalisation: uppercase, A–Z and 0–9 only.
- GST 18% (existing `Math.round(gross * 0.18)`); amounts stored in paisa.
- Payment methods at exit: CASH, CARD, UPI, WALLET. UPI payee from `DEMO_UPI_VPA` (placeholder default `sparking.demo@upi`).
- Vehicle types offered: CAR, SUV, MOTORCYCLE, BUS, TRUCK, VAN, BICYCLE; default CAR.
- Existing `/api/tokens` behaviour must not change.
- No schema changes.

## Review Focus

1. Image with no plate found → screen says "No plate found", plate field stays editable, entry still possible by typing. (Task 4, Task 6)
2. Same plate entered twice → 409 "already inside", no second token. (Task 5)
3. Lot full / no slot for that vehicle type → 409 "No free slot for <type>", no token created. (Task 5)
4. Reader unreachable or stale tunnel URL → 503 "Plate reader offline"; UI keeps manual typing. (Task 4, Task 6)
5. Phone-camera photo over Vercel's 4.5 MB body limit → browser downsizes to max 1600 px JPEG before upload; server rejects > 4 MB with 413. (Task 5, Task 6)

---

### Task 1: Plate reader service

**Files:**
- Create: `alpr-service/app.py`, `alpr-service/requirements.txt`, `alpr-service/Dockerfile`, `alpr-service/tests/test_app.py`, `alpr-service/README.md`

**Interfaces:**
- Produces: `GET /health` → `{"ok": true}`; `POST /read` (multipart field `image`) → `{"plates": [{"text": str, "confidence": float, "box": {"x1": int, "y1": int, "x2": int, "y2": int}}]}` sorted by confidence desc; 401 without the bearer key; 400 for an undecodable image.
- `create_app(reader: Callable[[np.ndarray], list[dict]], api_key: str) -> FastAPI` so tests inject a fake reader; the module-level `app` builds the real fast-alpr reader lazily from env `ALPR_API_KEY`.

- [ ] **Step 1: Write failing tests** in `tests/test_app.py` with a fake reader returning two plates (confidence 0.6 and 0.9): `test_health_ok`; `test_read_requires_key` (no header → 401, wrong key → 401); `test_read_sorts_by_confidence` (first plate confidence 0.9); `test_read_rejects_non_image` (bytes `b"nope"` → 400).
- [ ] **Step 2: Run** `cd alpr-service && python -m pytest -q` → FAIL (no module `app`).
- [ ] **Step 3: Implement `create_app`** in `app.py`: decode with `cv2.imdecode`; real reader wraps `fast_alpr.ALPR(detector_model=..., ocr_model=...)` `.predict(frame)` mapping `result.detection.bounding_box` and `result.ocr.text/confidence`; compare the key with `hmac.compare_digest`.
- [ ] **Step 4: Run** `python -m pytest -q` → 4 passed.
- [ ] **Step 5: Dockerfile** (`python:3.11-slim`, `libgl1 libglib2.0-0`, `uvicorn app:app --host 0.0.0.0 --port 8090`); README with build/run commands.
- [ ] **Step 6: Commit** `feat(alpr): plate reader service (fast-alpr, FastAPI)`.

### Task 2: Run the reader on the Mac + sample plates

**Files:**
- Modify: `~/sparking-media/start.sh` (outside repo), `.env.example`
- Create: `public/demo/plates/*.jpg` (6–10 images), `public/demo/plates/README.md` (source + licence per image)

**Interfaces:**
- Produces: reader reachable at `ALPR_URL` (quick tunnel to `127.0.0.1:8090`); Vercel env `ALPR_URL`, `ALPR_API_KEY` set for production; key stored in `~/sparking-media/api-credentials.env`.

- [ ] **Step 1:** Generate `ALPR_API_KEY` (`openssl rand -hex 24`) into `api-credentials.env`; `docker build -t sparking-alpr alpr-service` and run `--name sparking-alpr --restart unless-stopped -p 127.0.0.1:8090:8090 -e ALPR_API_KEY`.
- [ ] **Step 2:** Pick 6–10 clear, openly licensed Indian plate photos; record source and licence in the README.
- [ ] **Step 3: Verify locally:** `curl -H "Authorization: Bearer $ALPR_API_KEY" -F image=@public/demo/plates/<one>.jpg 127.0.0.1:8090/read` → the plate's text as first result for at least 5 of the samples (drop the ones it misreads).
- [ ] **Step 4:** Extend `start.sh` to start `sparking-alpr` and a third tunnel, printing `ALPR_URL=`; run it; set `ALPR_URL`/`ALPR_API_KEY` on Vercel production (CLI, value from file) and add both to `.env.example` (empty).
- [ ] **Step 5: Verify through the tunnel:** same curl against `$ALPR_URL/read` → same result; without the header → 401.
- [ ] **Step 6: Commit** `feat(gate-demo): sample plate images` (repo files only).

### Task 3: Extract shared parking rules

**Files:**
- Create: `src/lib/parking/tokens.ts`, `src/lib/parking/tokens.test.ts`
- Modify: `src/app/api/tokens/route.ts`, `src/app/api/tokens/[id]/route.ts`

**Interfaces:**
- Produces:
  - `allocateSlot(input: { parkingLotId: string; vehicleType?: VehicleType }): Promise<AllocatedSlot | null>` (moved verbatim)
  - `createToken(input: { parkingLotId: string; tokenType: TokenType; licensePlate?: string; vehicleType?: VehicleType; expectedDuration?: number }): Promise<TokenWithSlot>` (token number, QR, vehicle upsert — moved verbatim)
  - `calculateParkingFee(parkingLotId: string, entryTime: Date, exitTime: Date): Promise<number>` (moved verbatim)
  - `completeToken(tokenId: string, payment?: { paymentMethod: PaymentMethod; paymentRef?: string }): Promise<{ token: TokenWithSlot; transaction: Transaction }>` (moved verbatim, including slot release and occupancy end)

- [ ] **Step 1: Write failing tests** (mock `@/lib/db`): `calculateParkingFee` with an HOURLY rule `{ baseRate: 2000, hourlyRate: 2000 }` and a 2-minute stay → `2000`; 61 minutes → `4000`; no rule, 30 minutes → `5000`. `completeToken` without payment → created transaction has `paymentStatus: 'PENDING'`, `paidAt: null`; with `{ paymentMethod: 'UPI' }` → `'COMPLETED'`.
- [ ] **Step 2: Run** `npx vitest run src/lib/parking` → FAIL (module missing).
- [ ] **Step 3: Move** the four functions out of the route files unchanged; routes call them.
- [ ] **Step 4: Run** `npx vitest run` → all pass; `npx tsc --noEmit` → no new errors.
- [ ] **Step 5: Commit** `refactor(tokens): share entry/exit/fee rules in lib/parking`.

### Task 4: Reader client

**Files:**
- Create: `src/lib/alpr/client.ts`, `src/lib/alpr/client.test.ts`

**Interfaces:**
- Produces: `normalizePlate(raw: string): string`; `readPlate(image: Blob): Promise<PlateReading[]>` where `PlateReading = { text: string; confidence: number; box: { x1: number; y1: number; x2: number; y2: number } }` (text normalised); throws `AlprUnavailableError` on network error, timeout (10 s) or 5xx; throws `AlprNotConfiguredError` when env is missing.

- [ ] **Step 1: Write failing tests:** `normalizePlate(' ka-01 ab 1234 ')` → `'KA01AB1234'`; `readPlate` sends `Authorization: Bearer <key>` and returns normalised texts (stub `fetch`); fetch rejects → `AlprUnavailableError`; 502 → `AlprUnavailableError`; empty `plates` → `[]`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → pass.
- [ ] **Step 5: Commit** `feat(gate-demo): plate reader client`.

### Task 5: Gate rules and API

**Files:**
- Create: `src/lib/parking/gate.ts`, `src/lib/parking/gate.test.ts`, `src/app/api/gate-demo/read/route.ts`, `src/app/api/gate-demo/entry/route.ts`, `src/app/api/gate-demo/exit/route.ts`, `src/app/api/gate-demo/pay/route.ts`, `src/app/api/gate-demo/active/route.ts`

**Interfaces:**
- Consumes: Task 3 `createToken`, `completeToken`; Task 4 `readPlate`, `normalizePlate`.
- Produces:
  - `gateEntry({ parkingLotId, licensePlate, vehicleType }): Promise<TokenWithSlot>` — throws `GateError(409, 'already inside')` if an ACTIVE token with that plate exists in the lot; `GateError(409, 'No free slot for <type>')` if allocation returns null (no token created); creates an ANPR token, sets slot `status: 'OCCUPIED', isOccupied: true`, creates a `SlotOccupancy { slotId, tokenId, vehicleId }`.
  - `gateExit({ parkingLotId, licensePlate }): Promise<{ token, transaction }>` — `GateError(404, 'No car with this plate inside')`; calls `completeToken(id)` with no payment.
  - `payTransaction({ transactionId, paymentMethod }): Promise<Transaction>` — `GateError(404)` unknown; `GateError(409, 'Already paid')` unless PENDING; sets COMPLETED, method, `paidAt`.
  - `listActiveGateTokens(parkingLotId): Promise<Array<{ tokenId, tokenNumber, licensePlate, entryTime, slotNumber }>>` (ANPR, ACTIVE) and `listPendingPayments(parkingLotId)`.
  - Routes (role-checked): `POST read` (multipart `image`, > 4 MB → 413, reader down → 503 `{ error: 'Plate reader offline' }`, returns `{ plates }`); `POST entry`; `POST exit`; `POST pay`; `GET active?lotId=` → `{ inside, pendingPayments }`. `GateError` maps to its status with `{ error }`.

- [ ] **Step 1: Write failing tests** (mock db and Task 3 functions) for each `GateError` case above, the happy entry (slot set OCCUPIED, occupancy created, token type ANPR), happy exit (no payment passed), and pay (COMPLETED with `paidAt`).
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** `npx vitest run` → pass.
- [ ] **Step 5: Commit** `feat(gate-demo): gate entry/exit/pay API`.

### Task 6: Gate Demo screen

**Files:**
- Create: `src/app/dashboard/gate-demo/page.tsx`, `src/components/gate-demo/GatePanel.tsx`, `src/components/gate-demo/PlateImage.tsx`, `src/components/gate-demo/PaymentStep.tsx`, `src/lib/gate-demo/image.ts`, `src/lib/gate-demo/image.test.ts`, `src/lib/gate-demo/samples.ts`
- Modify: `src/components/dashboard/sidebar-nav.tsx` (add "Gate Demo" under Operations), `src/components/camera/HlsPlayer.tsx` (`crossOrigin="anonymous"` on `<video>`)

**Interfaces:**
- Consumes: Task 5 routes.
- Produces: `downscaleImage(file: Blob, maxSide = 1600): Promise<Blob>` (JPEG 0.85); `formatElapsed(ms: number): string` → `HH:MM:SS`; `buildUpiLink(vpa: string, amountPaise: number, note: string): string` → `upi://pay?pa=<vpa>&pn=SParking&am=<rupees 2dp>&cu=INR&tn=<note>`; `SAMPLE_PLATES: { src: string; label: string }[]`.

- [ ] **Step 1: Write failing tests** for `formatElapsed(3_723_000)` → `'01:02:03'` and `buildUpiLink('a@upi', 2360, 'R-1')` → `'upi://pay?pa=a@upi&pn=SParking&am=23.60&cu=INR&tn=R-1'`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** helpers and the page per the spec sketch: lot selector; per panel image source (sample gallery, upload, Snap from a chosen ONLINE camera), plate image with box overlay, editable plate, "No plate found" / "Plate reader offline — type the plate" states; entry panel vehicle-type select and ticket card with live timer; exit panel bill → `PaymentStep` (Cash/Card/UPI/Wallet, UPI QR via `qrcode`) → receipt; "Cars inside" and "Payment pending" strips from `GET active` (poll every 5 s), clicking a car prefills the exit plate.
- [ ] **Step 4: Run** `npx vitest run`, `npx tsc --noEmit`, `npm run build` → pass.
- [ ] **Step 5: Commit** `feat(gate-demo): operator screen`.

### Task 7: Ship and verify end to end

- [ ] **Step 1:** `git push origin main`; wait for the Vercel production deployment to be READY.
- [ ] **Step 2: E2E on production** (script with Playwright + API calls, demo admin): read a sample image → plate text; entry → token with slot, slot OCCUPIED; entry again → 409; `GET /api/find-car?plate=` → found; exit → bill with gross, tax 18%, net; pay UPI → COMPLETED, receipt; exit again → 404. Screenshot the page at each stage.
- [ ] **Step 3:** Update the product doc's feature tour with a "Gate demo: plate in, plate out" section and screenshot.

---

## Revision: kiosk-driven demo (spec revision 2026-12-18)

Task 7 (ship) is superseded: the user pushes when ready; work is committed locally.

### Task 8: Billing and vehicle-type rules
- `calculateParkingFee`: `durationHours = Math.max(1, Math.ceil(minutes / 60))`. Test: no rule, 0-minute stay → `5000`.
- `CreateTokenInput.slotVehicleType?: VehicleType` (allocation uses it when set); `gateEntry` maps SUV and VAN to CAR slots. Test: SUV entry calls `createToken` with `vehicleType: 'SUV', slotVehicleType: 'CAR'`.

### Task 9: Completed journeys + kiosk host
- `listCompletedToday(parkingLotId)` → ANPR transactions with `paymentStatus: 'COMPLETED'` and `paidAt` today (lot timezone not needed: server day), newest first: `{ transactionId, licensePlate, tokenNumber, duration, netAmount, paymentMethod, paidAt, receiptNumber }`; `GET /api/gate-demo/active` adds `completedToday`.
- Proxy: `isKioskHost(host)` = host starts with `kiosk.` or ends with `:3001`; on a kiosk host `/` rewrites to `/kiosk/gate`. `/kiosk/gate` requires login (redirect to `/login?from=/kiosk/gate`). Tests in `src/__tests__/proxy/`.

### Task 10: Kiosk gate screen
- `src/app/kiosk/gate/page.tsx` + `src/components/kiosk-gate/*`; reuses `PlateImage`, `PaymentStep`, `prepareImage`, `captureVideoFrame`, `format.ts`.
- `npm run dev:kiosk` → `next dev -p 3001`.

### Task 11: Admin live sessions; remove dashboard Gate Demo
- `src/components/dashboard/LiveSessions.tsx` on the Dashboard (poll `GET /api/gate-demo/active` every 5 s, ticking timers).
- Delete `src/app/dashboard/gate-demo` and its sidebar link.

### Task 12: Verify locally on ports 3000 + 3001
- Run both against the Neon DB and the local plate reader; Playwright: kiosk entry → admin shows plate + timer → kiosk exit → bill with ≥ 1 h → pay → admin "Completed today". Screenshots of both screens.
