"""Application settings, loaded from environment variables (prefix-free) or a `.env` file."""
from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[2]
# built-in development defaults and the placeholders shipped in .env.example: never valid in production
PLACEHOLDER_SECRETS = frozenset({"", "change-me", "replace-with-a-long-random-string", "dev-integration-key",
                                 "dev-oms-secret", "dev-only-change-me-0f6c2b8e6c1d4a9e"})


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=str(BACKEND_DIR / ".env"), env_file_encoding="utf-8", extra="ignore",
                                      hide_input_in_errors=True)  # never echo secrets into logs

    app_name: str = "Logistics Intelligent"
    version: str = "1.0.0"
    env: str = "dev"  # dev | test | prod
    debug: bool = False

    database_url: str = f"sqlite:///{(BACKEND_DIR / 'data' / 'app.db').as_posix()}"
    db_echo: bool = False

    # --- security -----------------------------------------------------------------------------
    secret_key: str = "dev-only-change-me-0f6c2b8e6c1d4a9e"
    access_token_ttl_min: int = 60
    driver_access_token_ttl_min: int = 12 * 60
    refresh_token_ttl_days: int = 30
    cors_origins: list[str] = Field(default_factory=lambda: ["http://localhost:5173", "http://127.0.0.1:5173"])
    public_base_url: str = "http://localhost:5173"   # used to build customer tracking links
    api_base_url: str = "http://localhost:8000"      # used to build signed file URLs
    integration_api_key: str = "dev-integration-key"
    oms_secrets: dict[str, str] = Field(default_factory=lambda: {"generic": "dev-oms-secret"})

    # --- routing engines (LG stack: OSRM car/motorbike, Valhalla alternative) -------------------
    routing_provider: str = "auto"  # auto | osrm | valhalla | haversine
    osrm_car_url: str | None = None          # e.g. http://osrm-car:5000
    osrm_motorbike_url: str | None = None    # e.g. http://osrm-motorbike:5000
    osrm_truck_url: str | None = None
    valhalla_url: str | None = None          # e.g. http://valhalla:8002
    routing_timeout_s: float = 8.0
    osrm_max_table_size: int = 100
    matrix_cache_size: int = 256

    # --- geocoding (LG-FR-05) ---------------------------------------------------------------------
    geocoder: str = "builtin"  # builtin | nominatim | pelias
    nominatim_url: str | None = None
    pelias_url: str | None = None
    geocode_confidence_threshold: float = 0.6

    # --- Gemini via LiteLLM / OpenAI-compatible endpoint (LG-FR-35/63/72/114) ----------------------
    llm_enabled: bool = False
    llm_base_url: str = "http://localhost:4000/v1"   # LiteLLM proxy; or https://generativelanguage.googleapis.com/v1beta/openai
    llm_api_key: str | None = None
    llm_model_fast: str = "gemini-3.5-flash-lite"
    llm_model_chat: str = "gemini-3.8-flash"
    llm_rpm: int = 12
    llm_timeout_s: float = 20.0
    llm_cache_ttl_s: int = 3600
    llm_circuit_breaker_failures: int = 3
    llm_circuit_breaker_cooldown_s: int = 300

    # --- notifications (LG-FR-44) -----------------------------------------------------------------
    whatsapp_provider: str = "log"  # log | meta
    whatsapp_token: str | None = None
    whatsapp_phone_number_id: str | None = None
    whatsapp_api_version: str = "v21.0"
    whatsapp_template_lang: str = "id"
    eta_notify_shift_min: int = 15
    eta_notify_max_per_order: int = 2
    # staff / partner messages (procurement): DC PIC, store head, supplier
    email_provider: str = "log"  # log | smtp
    smtp_host: str | None = None
    smtp_port: int = 587
    smtp_user: str | None = None
    smtp_password: str | None = None
    smtp_from: str = "logistics@localhost"
    smtp_starttls: bool = True
    network_nightly_enabled: bool = True   # nightly forecast, weekly seasonality, PO review (scheduler leader)
    network_nightly_hour: int = 1          # local hour (Asia/Jakarta) after which the nightly network jobs run

    # --- messaging --------------------------------------------------------------------------------
    nats_url: str | None = None

    # --- storage ------------------------------------------------------------------------------------
    storage_dir: str = str(BACKEND_DIR / "data" / "uploads")
    max_upload_mb: int = 8
    file_url_ttl_s: int = 3600
    model_dir: str = str(BACKEND_DIR / "data" / "models")
    mlflow_tracking_uri: str | None = None

    # --- operations rules ---------------------------------------------------------------------------
    reopt_auto_apply_max_stops: int = 3        # LG-FR-33
    freeze_next_stop_min: int = 10             # LG-FR-33
    proposal_ttl_min: int = 15
    reopt_time_budget_s: float = 25.0          # LG-FR-30 (≤30 s end to end)
    traffic_delay_threshold_min: int = 10      # LG-FR-34
    max_delivery_attempts: int = 3
    idle_alert_min: int = 10                   # LG-FR-62
    offline_alert_min: int = 5
    off_route_meters: int = 300
    off_route_meters_approx_geometry: int = 1500
    off_route_consecutive: int = 3
    at_risk_threshold: float = 0.5
    at_stop_radius_m: int = 120
    ping_interval_s: int = 20                  # LG-FR-53 (15–30 s)
    consent_version: str = "2026-10-01"
    default_timezone: str = "Asia/Jakarta"

    # --- background processing ----------------------------------------------------------------------
    scheduler_enabled: bool = True
    run_jobs_in_process: bool = True
    job_workers: int = 2
    solver_in_process: bool = False   # OR-Tools holds the GIL: solve in a process pool unless testing
    solver_processes: int = 2
    eta_refresh_s: int = 60
    alerts_refresh_s: int = 30
    traffic_refresh_min: int = 15
    qc_dispatch_interval_s: int = 10
    qc_batch_max: int = 3
    weather_provider: str = "none"  # none | bmkg
    bmkg_url: str | None = None

    @field_validator("cors_origins", mode="before")
    @classmethod
    def _split_origins(cls, v):
        if isinstance(v, str):
            v = v.strip()
            if v.startswith("["):
                return json.loads(v)
            return [o.strip() for o in v.split(",") if o.strip()]
        return v

    @field_validator("oms_secrets", mode="before")
    @classmethod
    def _parse_secrets(cls, v):
        if isinstance(v, str):
            return json.loads(v) if v.strip() else {}
        return v

    @model_validator(mode="after")
    def _production_secret(self):
        if self.env == "prod" and (self.secret_key in PLACEHOLDER_SECRETS or len(self.secret_key) < 32):
            raise ValueError("SECRET_KEY must be a random value of at least 32 characters when ENV=prod, e.g. "
                             "python -c \"import secrets; print(secrets.token_hex(32))\"")
        return self

    def secret_usable(self, value: str | None) -> bool:
        """Integration secrets left at a placeholder disable that integration in production."""
        return bool(value) and (self.env != "prod" or value not in PLACEHOLDER_SECRETS)

    @property
    def is_sqlite(self) -> bool:
        return self.database_url.startswith("sqlite")


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
