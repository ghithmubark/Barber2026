"""إعدادات تشغيل نظام صالون الحلاقة.

الإعدادات تُقرأ من متغيرات البيئة أو من ملف backend/.env.
القيم الافتراضية مناسبة للتطوير المحلي فقط.
"""

from pydantic_settings import BaseSettings, SettingsConfigDict


DEFAULT_SECRET_KEY = "change-me-in-production"
KNOWN_WEAK_KEYS = {
    "",
    "secret",
    "secret-key",
    "secret_key",
    DEFAULT_SECRET_KEY,
    "replace-with-a-long-random-production-secret",
    "change-me",
    "admin",
    "password",
    "12345678901234567890123456789012",
}


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env", env_file_encoding="utf-8", extra="ignore"
    )

    app_name: str = "نظام صالون الحلاقة"
    environment: str = "development"
    secret_key: str = DEFAULT_SECRET_KEY
    access_token_expire_minutes: int = 60
    refresh_token_expire_days: int = 30
    database_url: str = "sqlite:///./salon.db"
    cors_origins: str = "http://localhost:2288"
    require_2fa: bool = False

    @property
    def is_production(self) -> bool:
        return self.environment.strip().lower() in ("production", "prod")

    @property
    def sqlalchemy_database_url(self) -> str:
        url = (self.database_url or "").strip()
        if url.startswith("postgres://"):
            return "postgresql+psycopg://" + url[len("postgres://") :]
        if url.startswith("postgresql://"):
            return "postgresql+psycopg://" + url[len("postgresql://") :]
        return url or "sqlite:///./salon.db"

    @property
    def cors_list(self) -> list[str]:
        origins = [o.strip() for o in self.cors_origins.split(",") if o.strip()]
        if self.is_production:
            origins = [o for o in origins if o != "*"]
        for mobile in ("https://localhost", "capacitor://localhost"):
            if mobile not in origins:
                origins.append(mobile)
        return origins

    @property
    def secure_secret(self) -> bool:
        key = (self.secret_key or "").strip()
        return len(key) >= 32 and key.lower() not in KNOWN_WEAK_KEYS

    @property
    def two_factor_required(self) -> bool:
        return self.require_2fa or self.is_production

    def runtime_errors(self) -> list[str]:
        errors: list[str] = []
        if self.is_production and not self.secure_secret:
            errors.append(
                "SECRET_KEY ضعيف أو غير مضبوط في الإنتاج: يجب أن يكون عشوائياً و32 حرفاً على الأقل."
            )
        return errors

    def runtime_warnings(self) -> list[str]:
        warnings: list[str] = []
        if not self.is_production and not self.secure_secret:
            warnings.append("تعمل في وضع التطوير بمفتاح افتراضي — لا تستخدم هذا في الإنتاج.")
        return warnings


settings = Settings()
