"""اتصال قاعدة البيانات وإدارة الجلسات.

SQLite افتراضياً للتطوير، وPostgreSQL (Supabase) عند ضبط DATABASE_URL.
"""

from sqlalchemy import create_engine, text
from sqlalchemy.orm import DeclarativeBase, sessionmaker

from app.core.config import settings

database_url = settings.sqlalchemy_database_url
_is_sqlite = database_url.startswith("sqlite")
connect_args = {"check_same_thread": False} if _is_sqlite else {}
_pool_options = (
    {}
    if _is_sqlite
    else {"pool_size": 5, "max_overflow": 5, "pool_recycle": 300, "pool_timeout": 30}
)

engine = create_engine(
    database_url,
    pool_pre_ping=True,
    connect_args=connect_args,
    **_pool_options,
)

SessionLocal = sessionmaker(
    bind=engine, autoflush=False, autocommit=False, expire_on_commit=False
)


class Base(DeclarativeBase):
    pass


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def column_exists(table: str, column: str) -> bool:
    """فحص آمن لوجود عمود، يعمل على SQLite وPostgreSQL."""
    try:
        with engine.connect() as conn:
            if _is_sqlite:
                rows = conn.execute(text(f"PRAGMA table_info({table})")).fetchall()
                return any(row[1] == column for row in rows)
            result = conn.execute(
                text(
                    "SELECT 1 FROM information_schema.columns "
                    "WHERE table_name = :t AND column_name = :c LIMIT 1"
                ),
                {"t": table, "c": column},
            ).fetchone()
            return result is not None
    except Exception:
        return False


def migrate_schema() -> None:
    """ترحيلات تراكمية آمنة تُشغّل بعد create_all.

    التطبيق جديد، لكن وجود هذه الدالة يسمح بإضافة أعمدة لاحقاً دون لمس البيانات.
    """
    additions = {
        "users": [
            ("barber_code", "VARCHAR(50)"),
            ("must_change_password", "BOOLEAN DEFAULT false"),
            ("token_version", "INTEGER DEFAULT 0"),
            ("permissions", "JSON"),
            ("totp_secret", "VARCHAR(255)"),
            ("totp_enabled", "BOOLEAN DEFAULT false"),
            ("totp_last_step", "INTEGER"),
            ("totp_recovery", "JSON"),
        ],
        "service_records": [
            ("note", "TEXT"),
            ("decided_note", "TEXT"),
            ("needs_review", "BOOLEAN DEFAULT false"),
        ],
    }
    with engine.begin() as conn:
        for table, columns in additions.items():
            for name, definition in columns:
                if not column_exists(table, name):
                    try:
                        conn.execute(
                            text(f"ALTER TABLE {table} ADD COLUMN {name} {definition}")
                        )
                    except Exception:
                        pass
