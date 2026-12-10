from functools import lru_cache
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    gemini_api_key: str = ""
    gemini_model: str = "gemini-3.1-flash-lite"
    gemini_fallback_models: str = "gemini-flash-latest,gemini-3-flash-preview,gemini-2.5-flash-lite"
    gemini_use_vertexai: bool = False
    db_backend: str = "sqlite"
    sqlite_path: str = "./data/lost_found.db"
    google_cloud_project: str = ""
    firebase_service_account_json: str = ""
    handoff_seal_secret: str = ""
    allowed_origins: str = "http://localhost:5173,http://localhost:8080"
    max_upload_mb: int = 4
    rate_limit_window_seconds: int = 60
    gemini_route_limit_per_window: int = 12
    recovery_max_failed_attempts: int = 5
    recovery_lockout_seconds: int = 900
    model_config = SettingsConfigDict(env_file=("../.env", ".env"), extra="ignore")

    @property
    def origins(self) -> list[str]:
        return [origin.strip() for origin in self.allowed_origins.split(",") if origin.strip()]

    @property
    def model_candidates(self) -> list[str]:
        candidates = [self.gemini_model.strip(), *(m.strip() for m in self.gemini_fallback_models.split(","))]
        return list(dict.fromkeys(model for model in candidates if model))

    @property
    def sealing_key_material(self) -> str:
        return self.handoff_seal_secret or self.gemini_api_key or "local-dev-sealing-key"


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
