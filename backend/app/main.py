import logging
import threading
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import Depends, FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from sqlalchemy import select

from .api import auth, catalog, history, inventory, monitoring, recognition, stats, training, users
from .api import settings as settings_api
from .config import settings
from .db import Base, SessionLocal, engine
from .deps import get_detector
from .models import Category, StorageLocation, User
from .realtime import manager
from .security import current_user, hash_password, user_from_token

log = logging.getLogger("inventory")


def seed():
    """Initial administrator and reference data (only if the DB is empty)."""
    with SessionLocal() as db:
        if not db.scalar(select(User).limit(1)):
            db.add(User(email=settings.admin_email.lower(), name="Administrator", role="admin",
                        password_hash=hash_password(settings.admin_password)))
            if settings.admin_password == "admin123":
                log.warning("Using the default administrator password - change it in your profile!")
        if not db.scalar(select(StorageLocation).limit(1)):
            shelf = StorageLocation(name="Shelf A", description="Main shelf")
            db.add_all([shelf, StorageLocation(name="Warehouse", description="Stock warehouse")])
            db.flush()
            db.add_all([Category(name=n, model_class=c, default_location_id=shelf.id, description=d)
                        for n, c, d in [("Bottles", "bottle", "Bottles and drink containers"),
                                        ("Cups", "cup", "Cups and glasses"),
                                        ("Books", "book", "Books and magazines")]])
        db.commit()


def _preload_model():
    """The model is loaded at startup. A failure does not stop the app - the error is shown to the user."""
    with SessionLocal() as db:
        det = get_detector(db)
    try:
        det.ensure_loaded()
        log.info("AI model loaded: %s", det.model_version)
    except Exception as e:
        log.error("Failed to load the AI model: %s", e)


@asynccontextmanager
async def lifespan(_: FastAPI):
    Base.metadata.create_all(engine)
    Path(settings.upload_dir).mkdir(parents=True, exist_ok=True)
    seed()
    if settings.preload_model:
        threading.Thread(target=_preload_model, daemon=True).start()
    yield


app = FastAPI(title="AI-based Inventory Management System", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=settings.cors_origins.split(","),
                   allow_methods=["*"], allow_headers=["*"])
Path(settings.upload_dir).mkdir(parents=True, exist_ok=True)
app.mount("/media", StaticFiles(directory=settings.upload_dir), name="media")

app.include_router(auth.router)  # /login is public; the other routes check authentication themselves
protected = [Depends(current_user)]
for r in (users.router, inventory.router, catalog.router, recognition.router, history.router,
          monitoring.router, settings_api.router, stats.router, training.router):
    app.include_router(r, dependencies=protected)


@app.websocket("/ws")
async def ws(websocket: WebSocket, token: str = ""):
    with SessionLocal() as db:
        try:
            user_from_token(token, db)
        except Exception:
            await websocket.close(code=4401)
            return
    await manager.connect(websocket)
    try:
        while True:
            await websocket.receive_text()  # keep the connection alive
    except WebSocketDisconnect:
        manager.disconnect(websocket)


@app.get("/api/health")
def health():
    with SessionLocal() as db:
        det = get_detector(db)
    return {"status": "ok", "model_loaded": det.model is not None, "model_error": det.load_error}
