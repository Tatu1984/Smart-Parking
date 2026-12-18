# ANPR gate demo: plate in, plate out — design

Date: 2026-12-18 · Status: approved 2026-12-18 (with the vehicle-type and payment changes below)

## Intent

Show prospective clients the whole parking loop, live, on the hosted demo
(sparking.infinititechpartners.com): a car "arrives", its number plate is read
by a real plate-recognition model, a slot is allocated and a timer starts; when
the car "leaves", the plate is read again, the session closes, and the fee is
calculated with a receipt.

The car's arrival is driven by an operator picking a plate image (not a real
car passing a camera). Everything after the image is real: plate reading,
allocation, timing, pricing, and the dashboards, kiosk and Find My Car updating.

## Goals

- A single operator screen that runs entry and exit from a plate image.
- Real plate reading with a pretrained YOLO-based model (no training).
- Entry: read plate → allocate slot → create an ANPR token → slot shows occupied
  → live timer.
- Exit: read plate → find that car's active session → compute duration, fee,
  18% GST → payment step (method chosen by the operator) → receipt → slot freed.
- All vehicle types: the operator picks the type at entry (Car, SUV, Motorcycle,
  Bus, Truck, Van, Bicycle) and allocation matches it.
- The rest of the product reflects it with no extra work: dashboard map, kiosk,
  Tokens, Transactions, Find My Car.

## Non-goals

- Reading plates automatically from the live CCTV stream (continuous detection).
- Training or fine-tuning a model.
- Gate hardware (boom barrier) control.
- Real payment-gateway charges at exit (payment is recorded, not charged).

## Anti-goals (failure even if it "works")

- A misread plate dead-ends the demo. The operator must be able to correct the
  plate before confirming.
- The demo pollutes or breaks the existing token and pricing logic used by the
  rest of the app.
- A second, divergent copy of the entry/exit business rules.

## Constraints

- Web app runs on Vercel (serverless, no Python, no GPU).
- The operator's Mac already hosts MediaMTX behind Cloudflare quick tunnels; the
  plate reader runs there too, same pattern. It is only available while the Mac
  is on, and its tunnel URL changes on restart (start.sh prints it).
- Database is Neon Postgres via Prisma; schema is applied with SQL scripts
  (no migration history).

## Approaches considered

| Approach | Trade-off | Decision |
| --- | --- | --- |
| **A. fast-alpr on the Mac** (pretrained YOLOv9 plate detector + fast-plate-ocr text reader, ONNX on CPU) | Free, images stay local, fits the on-site AI story; depends on the Mac being on | **Chosen** |
| B. Plate Recognizer cloud API | Most accurate, no Mac dependency; third-party account and data sharing | Rejected |
| C. Claude vision via API | Reads anything, runs on Vercel; not a dedicated ALPR engine, needs API key | Rejected |
| Train our own YOLO on an Indian plate dataset | YOLO only finds the plate; still needs OCR; days of work for worse results | Rejected for the PoC |

## Design

### 1. Plate reader service (`alpr-service/`, runs on the Mac)

- Python FastAPI app wrapping `fast-alpr` with its default pretrained models:
  detector `yolo-v9-t-384-license-plate-end2end`, OCR
  `cct-xs-v1-global-model`.
- `POST /read`: multipart image → `{ plates: [{ text, confidence, box: {x1,y1,x2,y2} }] }`,
  highest-confidence plate first. `GET /health`.
- Auth: `Authorization: Bearer <ALPR_API_KEY>`; anything else gets 401.
- Runs in Docker on Colima, bound to 127.0.0.1, exposed through a third
  Cloudflare quick tunnel. `~/sparking-media/start.sh` starts it and prints its URL.
- Vercel env: `ALPR_URL`, `ALPR_API_KEY`.

### 2. Shared entry/exit logic (`src/lib/parking/`)

Move the existing rules out of the route handlers so the demo and the Tokens
API share one copy:

- `allocateSlot()` and token creation from `POST /api/tokens`.
- `calculateParkingFee()` and token completion from `PATCH /api/tokens/[id]`.

The existing routes call the extracted functions; their behaviour does not change.

### 3. Gate API (`POST /api/gate-demo/read`, `/entry`, `/exit`, `/pay`)

Authenticated; roles ADMIN, SUPER_ADMIN, OPERATOR.

- `read`: image → forwards to the plate reader → returns the plate text,
  confidence and box. Normalises the text (uppercase, A–Z0–9 only).
- `entry` `{ parkingLotId, licensePlate, vehicleType }`: refuses if that plate
  already has an ACTIVE token in the lot ("already inside"); otherwise creates an
  ANPR token with the plate via the shared logic, marks the slot OCCUPIED (the car
  is inside, not just reserved) and opens a slot occupancy record.
- `exit` `{ parkingLotId, licensePlate }`: finds the ACTIVE token for the plate
  (404 "no car with this plate inside" otherwise) and completes it via the shared
  logic with no payment method, so the transaction is PENDING. Returns duration,
  gross, GST, net and the transaction id. The slot is freed at this point (the
  car has left the bay).
- `pay` `{ transactionId, paymentMethod: CASH | CARD | UPI | WALLET }`: marks the
  PENDING transaction COMPLETED with `paidAt` and the method, and returns the
  receipt. Refuses a transaction that is already paid.

Reading is a separate step from entry/exit so the operator can correct the plate
before confirming.

### 4. Operator screen (`/dashboard/gate-demo`, "Gate Demo" in the sidebar)

Two panels side by side, Entry gate and Exit gate:

```
┌ Entry gate ──────────────────────┐ ┌ Exit gate ───────────────────────┐
│ [sample plates ▾] [Upload] [Snap] │ │ [sample plates ▾] [Upload] [Snap]│
│ ┌───────── image ─────────┐       │ │ ┌───────── image ─────────┐      │
│ │   [ box around plate ]  │       │ │ │   [ box around plate ]  │      │
│ └─────────────────────────┘       │ │ └─────────────────────────┘      │
│ Plate: [KA01AB1234 ] 94%          │ │ Plate: [KA01AB1234 ] 92%         │
│ Vehicle: [Car ▾]   [Allow entry]  │ │                [Process exit]    │
│ ─ Ticket TK261218-3F2A9C          │ │ ─ Bill · parked 00:12:41         │
│   Slot B1-004 · Basement 1        │ │   ₹20.00 + GST ₹3.60 = ₹23.60    │
│   Parked 00:00:37 ▲ live timer    │ │   Pay: (Cash)(Card)(UPI)(Wallet) │
│                                   │ │   [Mark paid] → Receipt R-…      │
└───────────────────────────────────┘ └──────────────────────────────────┘
Cars inside now: KA01AB1234 (00:12:41) · MH02MN6789 (…)
```

- Image sources: a gallery of sample plate photos shipped in
  `public/demo/plates/`, an upload, and Snap (a frame from a chosen live camera
  via the existing HLS player).
- After reading, the image shows the detected box; the plate field is editable.
- Snap draws the current video frame to a canvas. The HLS player must load with
  `crossOrigin="anonymous"` (MediaMTX already sends `Access-Control-Allow-Origin: *`),
  or Safari's native HLS taints the canvas and the snapshot fails.
- Vehicle type: a selector with every type (Car, SUV, Motorcycle, Bus, Truck,
  Van, Bicycle), defaulting to Car; allocation matches the type.
- Payment step: after Process exit, the bill offers Cash, Card, UPI and Wallet.
  UPI shows a QR of a `upi://pay` link for the amount (demo payee). Mark paid
  calls `pay` and shows the receipt. An unpaid exit stays in a "Payment pending"
  list until paid.
- A "Cars inside" strip lists the demo's active ANPR tokens with live timers;
  clicking one prefills the exit plate.

### 5. Everything else

No changes needed: the dashboard map, kiosk, Tokens and Transactions pages and
Find My Car read the same tables.

## Builder's calls (stated, open to correction)

- Fees follow the existing pricing rule; a two-minute demo stay bills one hour
  (the current rounding). No "fast-forward" clock.
- The UPI payee in the QR is a placeholder demo VPA (configurable via
  `DEMO_UPI_VPA`); no money moves.
- Sample images come from an openly licensed source, with attribution in
  `public/demo/plates/README.md`.
- If the plate reader is unreachable, the screen says so and still lets the
  operator type a plate, so the demo can continue.

## Left to the builder

File layout inside `alpr-service/`, exact component structure, sample image
selection (6–10 clear Indian plates), and tests: unit tests for plate
normalisation and the gate API rules (already inside, not inside), plus an
end-to-end check of entry → exit against production after deploy.

## Revision 2026-12-18: the kiosk drives the journey (approved)

The operator screen inside the dashboard was the wrong place. The demo is two
screens shown side by side to the client: the **kiosk** (where the car arrives
and leaves) and the **admin** (which watches the journey).

- **Kiosk at its own address**, same codebase: `kiosk.infinititechpartners.com`
  (CNAME `kiosk` → `cd0b698347cb4516.vercel-dns-016.com` at BigRock), and locally
  port 3001 next to the admin on 3000. On a kiosk host, `/` opens the kiosk gate.
- **Kiosk gate** (`/kiosk/gate`, full screen, kiosk styling): Entry and Exit modes.
  Entry: sample car / snap camera → plate read (editable) → "Welcome <plate> →
  Slot <n> · <zone>", ticket number, running timer. Exit: same plate → duration,
  amount (minimum 1 hour) + 18% GST → payment (Cash/Card/UPI QR/Wallet) → "Thank
  you" with receipt. Signed in once with an operator account (redirects to login).
- **Minimum 1-hour charge:** every stay bills at least one hour, including the
  no-pricing-rule fallback (previously a 0-minute stay billed ₹0 there).
- **Vehicle types:** SUV and Van park in car slots; Bus, Truck and Bicycle get
  "No free slot" (this lot has no slots for them).
- **Admin "Live sessions"** panel on the Dashboard: plate, ticket, slot, ticking
  timer for cars inside via the kiosk; "Completed today" with duration, amount and
  payment method once paid.
- The dashboard Gate Demo page is removed; its API and components are reused.
