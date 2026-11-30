from pydantic_settings import BaseSettings, SettingsConfigDict

DEFAULT_MODEL = "yolo11n.pt"  # demonstration COCO model


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: str = "sqlite:///./inventory.db"
    # Path to custom weights, e.g. YOLO_MODEL_PATH=./models/best.pt.
    # If the file is missing, the default COCO model is used.
    yolo_model_path: str = DEFAULT_MODEL
    secret_key: str = "dev-secret-change-me-0123456789abcdef0123456789abcdef"
    token_ttl_min: int = 720
    admin_email: str = "admin@example.com"
    admin_password: str = "admin123"  # initial only; change it in .env and in your profile
    upload_dir: str = "uploads"
    max_upload_mb: int = 10
    default_conf: float = 0.5
    default_max_image_px: int = 1280
    preload_model: bool = True  # model is loaded when the server starts
    cors_origins: str = "*"


settings = Settings()
