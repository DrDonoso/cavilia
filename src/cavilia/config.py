from pathlib import Path
from typing import Literal
from urllib.parse import urlsplit

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy import URL

ServiceState = Literal["disabled", "incomplete", "ready"]


def service(*required: str, optional: tuple[str, ...] = ()) -> ServiceState:
    if all(required):
        return "ready"
    return "incomplete" if any((*required, *optional)) else "disabled"


def provider(url: str, model: str, key: str) -> ServiceState:
    state = service(url, model, optional=(key,))
    if state != "ready":
        return state
    try:
        parsed = urlsplit(url)
        if (
            parsed.scheme not in ("http", "https")
            or not parsed.hostname
            or parsed.username is not None
            or parsed.port == 0
            or parsed.query
            or parsed.fragment
        ):
            return "incomplete"
    except ValueError:
        return "incomplete"
    return "ready"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore", env_ignore_empty=True)

    postgres_host: str = "127.0.0.1"
    postgres_port: int = 5432
    postgres_user: str = "cavilia"
    postgres_password: str = ""
    postgres_db: str = "cavilia"
    public_url: str = "http://localhost:7781"
    secret_key: str = ""
    audio_dir: Path = Path("data/audio")
    max_audio_mb: int = Field(default=25, ge=1)
    max_transfer_mb: int = Field(default=1000, ge=1)
    app_version: str = "local"

    smtp_host: str = ""
    smtp_port: int = 587
    smtp_security: Literal["starttls", "tls", "plain"] = "starttls"
    smtp_username: str = ""
    smtp_password: str = ""
    smtp_from: str = ""
    google_client_id: str = ""
    google_client_secret: str = ""
    transcription_base_url: str = ""
    transcription_model: str = ""
    transcription_api_key: str = ""
    classification_base_url: str = ""
    classification_model: str = ""
    classification_api_key: str = ""

    @field_validator("public_url")
    @classmethod
    def origin_only(cls, value: str) -> str:
        url = urlsplit(value)
        if (
            url.scheme not in ("http", "https")
            or not url.hostname
            or url.username
            or url.path not in ("", "/")
            or url.query
            or url.fragment
        ):
            raise ValueError("PUBLIC_URL must be the external HTTP(S) origin")
        return value.rstrip("/")

    @property
    def database_url(self) -> URL:
        return URL.create(
            "postgresql+asyncpg",
            username=self.postgres_user,
            password=self.postgres_password,
            host=self.postgres_host,
            port=self.postgres_port,
            database=self.postgres_db,
        )

    @property
    def secure(self) -> bool:
        return self.public_url.startswith("https:")

    @property
    def audio_limit(self) -> int:
        return self.max_audio_mb * 1_000_000

    @property
    def transfer_limit(self) -> int:
        return self.max_transfer_mb * 1_000_000

    @property
    def smtp(self) -> ServiceState:
        if bool(self.smtp_username) != bool(self.smtp_password):
            return "incomplete"
        return service(self.smtp_host, self.smtp_from, optional=(self.smtp_username,))

    @property
    def google(self) -> ServiceState:
        return service(self.google_client_id, self.google_client_secret)

    @property
    def transcription(self) -> ServiceState:
        return provider(
            self.transcription_base_url,
            self.transcription_model,
            self.transcription_api_key,
        )

    @property
    def classification(self) -> ServiceState:
        return provider(
            self.classification_base_url,
            self.classification_model,
            self.classification_api_key,
        )


settings = Settings()
