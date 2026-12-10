from functools import lru_cache
from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    gemini_api_key: str = ""
    gemini_model: str = "gemini-3.1-flash-lite"
    gemini_fallback_models: str = "gemini-flash-latest,gemini-3-flash-preview,gemini-2.5-flash-lite"
    gemini_use_vertexai: bool = False
    db_backend: str = "sqlite"
    sqlite_path: str = "./data/lost_found.db"
    google_cloud_project: str = ""
    allowed_origins: str = "http://localhost:5173,http://localhost:8080"
    max_upload_mb: int = 5
    model_config = SettingsConfigDict(env_file=("../.env", ".env"), extra="ignore")

    @property
    def origins(self) -> list[str]:
        return [origin.strip() for origin in self.allowed_origins.split(",") if origin.strip()]

    @property
    def model_candidates(self) -> list[str]:
        candidates = [self.gemini_model.strip(), *(m.strip() for m in self.gemini_fallback_models.split(","))]
        return list(dict.fromkeys(model for model in candidates if model))


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
