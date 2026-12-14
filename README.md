# AI-based Inventory Management System

A web application that detects objects in a photo or camera frame with a YOLO model, counts them by category,
assigns them to storage locations and - **only after the user confirms** - updates the inventory and the quantity
history. It works on desktops, tablets and phones (in the browser).

```
backend/   FastAPI + SQLAlchemy + Ultralytics YOLO + OpenCV   (Python)
frontend/  React + TypeScript + Vite + Tailwind CSS + React Router + Lucide + Axios
docker-compose.yml   PostgreSQL 16 + API + nginx (HTTPS)
```

## Organizations, users and permissions

Sign-in with email and password (JWT; passwords hashed with bcrypt; 8 failed attempts block that email for 5 minutes).
The platform owner is created in an empty database from `ADMIN_EMAIL` / `ADMIN_PASSWORD` (`.env`); `SECRET_KEY` is required.

**Hierarchy: platform owner -> organization administrators -> users.**

| Account | Can |
|---|---|
| Platform owner | a separate **platform console** instead of the organization pages: platform overview (totals, trends, every organization compared, *needs attention* list), a monitoring page per organization (KPIs, charts, users, latest activity, low stock), create / rename / disable organizations, add administrators, change the AI model (shared by all organizations) |
| Organization administrator | everything inside their organization, including users and access roles |
| User | what their **access role** allows, plus personal exceptions |

**Isolation.** Every inventory record (items, categories, locations, recognitions, history, monitoring, reports,
roles) belongs to one organization. Once a request is signed in, every database query is filtered to that
organization automatically (`app/tenancy.py`, SQLAlchemy loader criteria), so a page cannot forget the filter;
live WebSocket updates only reach the same organization. Names (e.g. categories) are unique per organization.

**Permissions per tab and view.** Every tab and view (`app/permissions.py`) has a level: *Hidden*, *View* or *Edit*.
Examples of views: overview cards/charts/activity/low-stock, inventory prices, item deletion, exports, camera
capture, confirming recognitions, each of the six reports, recognition and training settings. A view that is not
set follows its tab and can never exceed it. Access roles (Users & roles -> Access roles) hold the levels;
new organizations start with *Manager*, *Staff* and *Viewer*; a user can also have personal exceptions.
The server enforces every level (403); the interface hides what is not allowed.

Every user can change their own name, email, profile photo and password (profile menu, top right).
History and the recognition list show who performed each action.

## Prices, sales and reports

Items have a **cost price** and a **sale price**. Every stock change stores the prices of that moment, and every
**stock decrease counts as a sale** (units x sale price; profit = units x (sale - cost)).

**Reports** (menu -> Reports): six reports per organization - *Inventory overview*, *Sales*, *Stock movements*,
*Low stock & reorder*, *AI recognition*, *Team activity*. Each is a grid of widgets:

- 55 metrics (stock value, revenue, profit, margin, units sold, movements, shortfall, recognition rate, ...)
- displays: KPI number with the change against the previous period, line, bars, donut, table
- filters: last 7 / 30 / 90 / 365 days or a date range, category, storage location
- **Customise**: add any metric to any report, change display, width and title, reorder, remove, rename the
  report (live preview), save the filters as defaults, or reset to the default layout
- export to Excel (one sheet per widget) or CSV, print / save as PDF

Money values are hidden for users without the *Prices* permission.

## Items: barcodes, units and variants

- **Barcode / SKU** per item (barcode unique per organization). **Scan** (Inventory page) reads EAN/UPC/Code 128/QR
  with the camera in any browser (ZXing; iPhone included; needs HTTPS or localhost) or from a USB scanner / typing.
  A known code opens a quick **+/− / set** dialog; an unknown code offers to create the item with it.
- **Units**: pcs, box, pack, pair, set, kg, g, l, ml, m, plus *pieces per box/pack* (shown as "4 box · 48 pcs").
- **Variants** (e.g. "Red / L", "500 ml"): their own stock row with own quantity, prices and barcode, linked to a base
  item (one level). Listed under the base item; deleting the base keeps the variants.

## Stock: locations, batches, expiry and stock-takes

- Each item's stock is held in **lots**: units at a storage location, optionally a **batch** with an **expiry date**.
  The item's quantity is the sum; units leave the earliest-expiring lot first (FEFO).
- **Operations** (Inventory → the warehouse button of an item): **Receive** (location, batch, expiry, supplier /
  delivery note, delivery cost - optionally becomes the cost price), **Sell**, **Transfer** between locations
  (batches move with the units), **Write off** (damaged / expired / lost / other). When a quantity goes down in the
  item form or the quick +/− dialog, you choose whether it was *sold*, *written off* or a *count correction*.
- **Only sales are revenue.** Write-offs and stock-take losses are valued at cost and reported separately
  (*Write-off value*, *Stock-take shrinkage*, *Write-offs by reason*). Whether a lower AI count means "sold" is an
  organization setting.
- **Expiring soon** lists batches within the warning period (Settings) or already expired, with value at risk.
- **Stock-takes**: count a location (or everything) by typing or **scanning** (each scan = +1), see the differences
  and their value, then apply - only counted items change, recorded as *stock-take* movements.
- Each operation has its own permission (Receive, Transfer, Write off, Stock-take) and is in the audit log.

## E-mail, notifications and scheduled reports

Configure a mail server in `.env` (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`,
`SMTP_STARTTLS`, and `APP_URL` for links). **Without one, nothing is lost:** every e-mail is kept in the outbox
(*Platform settings → E-mail*), where the owner can read it, e.g. to pass on a reset link.

- Each user chooses in their profile: **low stock** (right away / daily / off), **expiring batches**,
  **recognitions to confirm** (daily / off) and, for administrators, **security alerts** (5 failed sign-ins on an
  account within 15 minutes).
- A **daily summary** goes out once a day after the organization's chosen hour.
- **Scheduled reports** (Report → *E-mail me*): daily / weekly / monthly, covering 7-365 days, with the headline
  numbers in the e-mail and the full report attached (Excel or CSV).
- A background scheduler in the API runs every minute (`SCHEDULER_ENABLED=false` turns it off).

## Sign-in security

- **Forgot password?** on the sign-in page e-mails a one-time link (valid 1 hour; only its hash is stored). Resetting
  or changing a password signs the account out on every other device.
- **Two-factor sign-in** (profile): any authenticator app (TOTP, RFC 6238) via QR code, plus 10 one-time recovery
  codes. The platform owner can **require it for all administrators** (*Platform settings → Security*); until they
  set it up they only see the setup screen.
- Sign-in attempts are throttled; failed and successful sign-ins, password resets and 2FA changes are audited.

## Teaching the AI and learning from corrections

- **Teach the AI** (menu): pick or create an item (category), add photos (upload or camera) and drag a box around
  the item on each. About 20 photos from different angles / backgrounds is a good start.
- Every **confirmed recognition** is also training data: the user's corrections (cup → bottle), removed boxes and
  new categories become the right answers.
- The platform owner sees how much each organization contributed (*Platform settings → Learning*) and trains with
  `python -m training all --config training/configs/learn.yaml` (source `app`: reads the app's database; new items
  become new classes, mixed with COCO examples of the same classes). The result is `models/learned.pt`.

## Audit log

Every change is recorded with who, when, from which IP and the values **before → after**: items (incl. prices and
quick adjustments), categories, locations, users, access roles and permissions, settings, report customisation,
recognition confirm/reject, teaching photos, organizations, the AI model, sign-ins and failed sign-ins.
Organization admins see their organization's log (*Audit log*); the platform owner sees all of it, filterable per
organization. Filter by action, person and date; export CSV/XLSX. Passwords are never stored.

## Backups

The `backup` service (docker-compose) makes a PostgreSQL dump and an archive of all uploaded photos every night
(after `BACKUP_HOUR`, default 02:00 UTC) and on first start, into `./backups`, keeping `BACKUP_KEEP_DAYS` (14) days.

```bash
# restore a database dump (stops nothing; replaces the current data)
docker compose exec -T db pg_restore -U inventory -d inventory --clean --if-exists < backups/db_YYYY-MM-DD_HHMM.dump
# restore photos
docker compose run --rm -v ./backups:/b api sh -c "tar -xzf /b/uploads_YYYY-MM-DD_HHMM.tar.gz -C /srv/uploads"
```

## Phone on the same Wi-Fi (no hosting needed)

`start.bat` starts the app and keeps it reachable from phones on the same network - **same data as the PC**:

1. **Double-click `start.bat`.** It starts Docker, checks the PC's current network address and - if it changed
   (new Wi-Fi, router gave a new address) - renews the HTTPS certificate with the local certificate authority in
   `certs/` (`tools/lan_cert.py`; earlier addresses stay valid, so home Wi-Fi and a phone hotspot both work).
   It opens https://localhost and prints the phone address.
2. **In the app:** profile menu → **Open on phone** shows a QR code for the current address.
3. **First time on a phone:** open `https://<pc-address>/ca.crt` and trust it (iPhone: install the profile, then
   Settings → General → About → Certificate Trust Settings). Once per phone - renewed certificates keep working.

Notes: the PC must be on with Docker running. Company and guest Wi-Fi networks often block devices from reaching
each other - use home Wi-Fi or the phone's hotspot. Windows Firewall must allow Docker (`com.docker.backend`) on
the network's profile. `start.bat dev` also starts the development servers (http://localhost:5173), which use a
separate development database; `backend/scripts/copy_sqlite_to_postgres.py` copies development data into Docker.

## Architecture

| Layer | Files |
|---|---|
| REST routes | `backend/app/api/` - `auth`, `users`, `inventory`, `catalog` (categories, locations), `recognition`, `history` (+ exports), `monitoring`, `settings`, `stats` |
| Services | `services/image_service.py` (validation, preparation), `object_detector.py` (YOLO, independent of inventory), `recognition_service.py`, `inventory_service.py`, `export_service.py` |
| Data | `models.py`: `User`, `InventoryItem`, `Category`, `StorageLocation`, `RecognitionOperation`, `DetectionResult`, `InventoryTransaction`, `MonitoringConfiguration` |
| Real time | `GET /ws` - operation status notifications (with a periodic fallback check; sign-in required) |

Operation statuses: `PROCESSING -> PENDING_REVIEW -> CONFIRMED | REJECTED`, or `FAILED` on error (can be retried).
The inventory is **never** changed before confirmation; confirmation and history entries happen in a single DB transaction.

## Quick start (development)

**Server** (Python 3.12):
```bash
cd backend
python -m venv .venv && .venv\Scripts\activate        # Linux/macOS: source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload                          # http://localhost:8000/docs
```
SQLite (`inventory.db`) is created automatically together with sample reference data (categories Bottles/Cups/Books
-> YOLO classes bottle/cup/book; locations "Shelf A", "Warehouse"). The model is loaded when the server starts;
`yolo11n.pt` is downloaded automatically (internet required the first time). If the model cannot be loaded this is
shown clearly in Settings and the recognition operation is marked `FAILED` - results are never fabricated.
Default development login: `admin@example.com` / `admin123` (change it in your profile).

**Client**:
```bash
cd frontend && npm install && npm run dev              # http://localhost:5173
```
Browsers only allow the camera over HTTPS or `localhost`.

## AI model: demonstration vs. custom

- The default `yolo11n.pt` is a **demonstration COCO model** (80 generic classes: bottle, cup, book, laptop, person...).
  It does not recognise specific warehouse products.
- For custom weights: `YOLO_MODEL_PATH=./models/best.pt` (`.env`) or *Settings -> Model weights file*.
  If the given file does not exist, the default model is used and a warning is shown.
- Accuracy (mAP, counting error) has **not been measured** - see `scripts/evaluate.py` to do it with your own data.

## Docker deployment

```bash
mkdir certs   # put fullchain.pem and privkey.pem here (e.g. mkcert or Let's Encrypt)
# create .env from .env.example (SECRET_KEY, ADMIN_PASSWORD)
docker compose up --build
```
App: `https://<server-address>`. Put custom weights in `backend/models/` and set
`YOLO_MODEL_PATH=/srv/models/best.pt`. Configuration example: `.env.example`.

## Focusing on the item you care about

A generic model sees everything in a photo (people, chairs, background). Recognition therefore filters its output:

- **Only my categories** (default): only objects whose YOLO class belongs to one of your categories are counted.
  Anything else is ignored - the result says how many objects were skipped and offers "Show all objects".
- **One item** mode: only the most prominent object (confident, large, near the centre) is counted. The others stay
  listed but greyed out, so you can restore them.
- **Minimum object size** (Settings, default 1% of the image) drops tiny background objects. Detections below 25%
  confidence are never listed.

Choose the mode per photo on the Recognition page; the defaults live in Settings (admin).

## Automatic monitoring - limitation

Frames are captured by the **browser**, so monitoring only works while the app is open and the camera is available
(interval 1-60 min). Closing the tab or reloading the page stops it - the UI shows this and the server state is reset.
Frames that fail to upload are queued and re-sent in order. Every frame becomes a recognition operation that must
be confirmed.

## Tests and code quality
```bash
cd backend && pytest && ruff check .     # 62 tests using a fake detector (PyTorch not required)
cd frontend && npm run e2e                # browser tests (Playwright, uses the installed Microsoft Edge)
cd frontend && npm test && npm run build
```

## API summary

`/api/auth/login|me|me/password|me/avatar` - `/api/users`, `/api/roles`, `/api/permissions/catalog` (admin) -
`/api/organizations` (owner: CRUD) - `/api/platform/overview|model`, `/api/platform/organizations/{id}[/admins]` (owner) -
`/api/reports`, `/api/reports/metrics`, `/api/reports/{key}` (GET/PUT), `/{key}/data|preview|export|reset` -
`/api/inventory` (GET, POST, GET/PUT/DELETE `/{id}`, `/low-stock`, `/{id}/image`) -
`/api/recognition/upload|camera` (202), `GET /api/recognition[/{id}]`, `/{id}/confirm|reject|retry` -
`/api/categories`, `/api/locations` (CRUD) - `/api/history[/{id}]` -
`/api/export/inventory|history|recognition?format=csv|xlsx` -
`/api/monitoring` (GET), `/start`, `/stop`, `PUT /configuration` - `/api/settings` - `/api/stats`.

## General-purpose object detection

The detector is general-purpose: it is not specialised for retail or any industry. It recognises the objects in
its **trained class vocabulary** only - it does not recognise every possible object. Detections below the confidence
threshold are shown as **UNKNOWN** (the model's guess is shown as a hint, never used as a label) and must be
assigned to a category or removed before a recognition can be confirmed.

The inventory treats detections as generic objects: assign any object to any category, rename it or create a new
category directly in the review (renaming a confident detection links its class for next time), correct quantities
and confirm. A category can match several model class names, comma-separated and case-insensitive
(`cup, mug, coffee cup`), so models trained on different datasets work with the same categories.

### Training pipeline (`backend/training/`)

Configured by YAML (`training/configs/*.yaml`) with environment-variable overrides
(`TRAIN_EPOCHS`, `TRAIN_MODEL`, `TRAIN_MAX_PER_CLASS`, `TRAIN_BATCH`, `TRAIN_IMGSZ`, `TRAIN_DEVICE`, `TRAIN_DATA_DIR`, ...).

```bash
cd backend
python -m training classes --source openimages --search phone   # find class names
python -m training download --config training/configs/general.yaml
python -m training prepare  --config training/configs/general.yaml
python -m training validate --config training/configs/general.yaml
python -m training train    --config training/configs/general.yaml   # --resume continues an interrupted run
python -m training evaluate --config training/configs/general.yaml
python -m training export   --config training/configs/general.yaml
python -m training all      --config training/configs/general.yaml   # everything above
python -m training compare  --config training/configs/general.yaml --weights models/general-everyday.pt --weights yolo11m.pt
                                                              # side-by-side AP on held-out Open Images photos
```

| Step | What it does |
|---|---|
| download | COCO 2017 and Open Images V7 **subsets**: only the configured classes, at most `max_per_class` images per class (no full-dataset downloads; the Open Images *train* annotations (2.3 GB) need `allow_large_annotations: true`). Objects365 and your own datasets (YOLO folder or COCO JSON) are imported manually from disk. |
| prepare | maps each dataset's class names to one unified vocabulary, drops crowd/group boxes (they cannot be counted), clips boxes, splits train/val/test (every class gets validation images where possible), writes a YOLO dataset + `summary.json` |
| validate | unreadable images, missing/malformed labels, class ids, boxes outside the image, classes with too few examples |
| train | transfer learning from pretrained Ultralytics YOLO weights; `last.pt`/`best.pt` plus a checkpoint every `save_period` epochs; early stopping |
| evaluate | mAP@0.5, mAP@0.5:0.95, precision, recall and per-class AP on the **test** split (never used for training), saved as JSON |
| export | installs `models/<name>.pt` (+ metadata JSON) for the app; optional ONNX/other formats |

`configs/general.yaml` covers ~33 everyday classes (people, clothing, electronics, furniture, household, food,
office supplies, tools, vehicles, animals, sports equipment). `configs/general-large.yaml` is the same list on a
yolo11m base with far more data (several GB, hours of GPU). `configs/quick.yaml` is a 3-class smoke test.
Use the trained model via *Settings -> Model weights file* (`./models/general-everyday.pt`, Docker: `/srv/models/...`).
Requires the CUDA build of PyTorch for GPU training: `pip install torch torchvision --index-url https://download.pytorch.org/whl/cu126`.

## Training on your own confirmed photos

1. Use the app and **confirm** recognitions, fixing wrong labels with the Category dropdown - confirmed photos are the training data.
2. *Settings -> Training data* shows how many labelled objects you have per class (aim for ~100 each) and downloads a ready-made dataset (ZIP).
3. Train (GPU is used automatically; install the CUDA build of PyTorch once):
   ```bash
   pip install --upgrade torch torchvision --index-url https://download.pytorch.org/whl/cu126
   cd backend && python -m scripts.train --zip training_dataset.zip
   ```
   `--zip` also accepts a Roboflow "YOLO" export; `--data path/to/data.yaml` uses an extracted dataset; `--from-db` builds from the local DB.
4. The script prints validation accuracy per class and saves `models/custom_<date>.pt`; put that path in *Settings -> Model weights file*.
5. Keep using the app, correct mistakes, and retrain every few weeks (`--model models/custom_<date>.pt` continues from the last result).

## Training data and evaluation
```bash
cd backend
python -m scripts.make_dataset --from-db --out dataset                 # confirmed operations -> YOLO format
python -m scripts.make_dataset --images photos/ --classes bottle,cup --out dataset
yolo detect train data=dataset/data.yaml model=yolo11n.pt epochs=50 imgsz=640
python -m scripts.evaluate counts --images testdata/ --labels testdata/labels.csv --conf 0.5
python -m scripts.evaluate map --data dataset/data.yaml --weights runs/detect/train/weights/best.pt
```

## Notes
- Detections without a category create a category from the YOLO class on confirmation (rename it later on the Categories page).
- Applying results: "set quantity" (default) or "add"; optionally, items in the same location that are not in the photo are set to 0.
- Deleting an inventory item keeps its quantity history (shown as a deleted item).
- Migrations: `alembic upgrade head` (Docker does this automatically).
- Categories and locations cannot be deleted while inventory items use them.
