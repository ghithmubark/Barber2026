"""بيانات أولية/idempotent للصالون.

في الإنتاج: حساب admin واحد فقط بكلمة مرور من BOOTSTRAP_ADMIN_PASSWORD.
في التطوير: حسابات تجريبية + موظفون وعمليات تجريبية.
"""

import json
import logging
import os
from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.database import Base, SessionLocal, engine, migrate_schema
from app.core.security import hash_password
from app.models.models import (
    Company,
    Employee,
    AppSetting,
    ReferenceOption,
    ServiceRecord,
    ServiceStatus,
    User,
    UserRole,
    utcnow,
)

logger = logging.getLogger("uvicorn.error")

DEMO_PASSWORDS = ("Admin@12345", "Manager@12345", "Barber@12345", "Viewer@12345")


def run_seed(db: Session) -> None:
    if settings.is_production:
        password = os.environ.get("BOOTSTRAP_ADMIN_PASSWORD", "").strip()
        if len(password) < 12:
            raise RuntimeError(
                "قاعدة البيانات فارغة في الإنتاج: اضبط BOOTSTRAP_ADMIN_PASSWORD "
                "(12 حرفاً على الأقل) قبل أول تشغيل. لن تُطبع كلمة المرور."
            )
        db.add(
            User(
                username="admin",
                full_name="مدير النظام",
                password_hash=hash_password(password),
                role=UserRole.admin,
                company_code="SALON",
                must_change_password=True,
            )
        )
    else:
        demo_raw = os.environ.get("SEED_DEMO_USERS", "").strip()
        demos = []
        if demo_raw:
            try:
                demos = json.loads(demo_raw)
            except ValueError as exc:
                raise RuntimeError(f"SEED_DEMO_USERS ليس JSON صالحاً: {exc}")
        if not demos:
            demos = [
                {"u": "admin", "p": "Admin@12345", "role": "admin", "name": "مدير النظام"},
                {"u": "manager", "p": "Manager@12345", "role": "supervisor", "name": "مدير الصالون"},
                {"u": "viewer", "p": "Viewer@12345", "role": "viewer", "name": "مستعرض التقارير"},
                {"u": "barber1", "p": "Barber@12345", "role": "barber", "name": "الحلاق أحمد", "barber_code": "BRB-001"},
                {"u": "barber2", "p": "Barber@12345", "role": "barber", "name": "الحلاق محمد", "barber_code": "BRB-002"},
            ]
        for item in demos:
            username = str(item.get("u") or "").strip()
            password_value = str(item.get("p") or "")
            if not username or not password_value:
                continue
            if db.scalar(select(User.id).where(User.username == username)):
                continue
            db.add(
                User(
                    username=username,
                    full_name=str(item.get("name") or username),
                    password_hash=hash_password(password_value),
                    role=UserRole[str(item.get("role") or "barber")],
                    barber_code=item.get("barber_code"),
                    company_code="SALON",
                )
            )

    if not db.scalar(select(Company.id).where(Company.code == "SALON")):
        db.add(Company(code="SALON", name="صالون الحلاقة"))

    for value in ("حلاقة", "ذقن", "حلاقة وذقن", "عناية", "أخرى"):
        exists = db.scalar(
            select(ReferenceOption.id).where(
                ReferenceOption.category == "service_type", ReferenceOption.value == value
            )
        )
        if not exists:
            db.add(ReferenceOption(category="service_type", value=value))

    sample = [
        ("80045", "أحمد علي محمد", "مشرف", "الإدارة", "السكر"),
        ("80112", "محمد حسن علي", "مهندس", "الصيانة", "السكر"),
        ("80231", "علي أحمد صالح", "فني", "الإنتاج", "السكر"),
        ("80344", "خالد محمد", "مراقب", "الجودة", "السكر"),
        ("80455", "حسين عبدالله", "محاسب", "المالية", "راس عيسى"),
        ("80566", "عمر سالم", "سائق", "النقل", "راس عيسى"),
        ("80677", "فهد ناصر", "إداري", "الإدارة", "راس عيسى"),
        ("80788", "يوسف إبراهيم", "فني", "الصيانة", "راس عيسى"),
    ]
    for code, name, job, department, company in sample:
        if not db.scalar(select(Employee.id).where(Employee.employee_code == code)):
            db.add(
                Employee(
                    employee_code=code,
                    name=name,
                    job_title=job,
                    department_name=department,
                    company_name=company,
                )
            )

    db.commit()

    if settings.is_production:
        return

    if db.scalar(select(ServiceRecord.id).limit(1)):
        return

    barber = db.scalar(select(User).where(User.username == "barber1"))
    if not barber:
        return
    now = utcnow()
    demo_services = [
        ("80045", 25.0, ServiceStatus.approved, timedelta(days=2)),
        ("80112", 15.0, ServiceStatus.approved, timedelta(days=2, hours=1)),
        ("80231", 40.0, ServiceStatus.pending, timedelta(days=1)),
        ("80344", 20.0, ServiceStatus.pending, timedelta(hours=3)),
    ]
    for index, (code, amount, status, ago) in enumerate(demo_services, start=1):
        employee = db.scalar(select(Employee).where(Employee.employee_code == code))
        submitted = now - ago
        day = submitted.strftime("%Y%m%d")
        db.add(
            ServiceRecord(
                service_number=f"SRV-{barber.barber_code or 'BRB001'}-{day}-{index:03d}",
                barber_id=barber.id,
                barber_code_snapshot=barber.barber_code or "BRB-001",
                barber_name_snapshot=barber.full_name,
                employee_id=employee.id if employee else None,
                employee_code=code,
                employee_name_snapshot=employee.name if employee else None,
                department_snapshot=employee.department_name if employee else None,
                company_snapshot=employee.company_name if employee else None,
                service_type="حلاقة" if index % 2 else "حلاقة وذقن",
                amount=amount,
                status=status,
                submitted_at=submitted,
                decided_at=submitted + timedelta(minutes=10) if status != ServiceStatus.pending else None,
            )
        )
    db.commit()


def seed_if_empty(db: Session) -> bool:
    if db.scalar(select(User.id).limit(1)) is not None:
        return False
    run_seed(db)
    return True


def force_demo_password_changes(db: Session) -> None:
    """في الإنتاج: استبدال كلمة admin التجريبية بكلمة Bootstrap إن وُجدت،
    وإجبار بقية الحسابات التجريبية على تغيير كلمات مرورها."""
    from app.core.security import verify_password

    bootstrap = os.environ.get("BOOTSTRAP_ADMIN_PASSWORD", "").strip()
    changed = False
    for user in db.scalars(select(User)).all():
        if not any(verify_password(password, user.password_hash) for password in DEMO_PASSWORDS):
            continue
        if user.username == "admin" and len(bootstrap) >= 12:
            user.password_hash = hash_password(bootstrap)
            user.must_change_password = False
            logger.warning("تم استبدال كلمة المرور التجريبية لحساب admin بقيمة BOOTSTRAP_ADMIN_PASSWORD.")
        else:
            user.must_change_password = True
            logger.warning("حساب تجريبي في الإنتاج يُطلب تغيير كلمة مروره: %s", user.username)
        changed = True
    if changed:
        db.commit()


def ensure_salon_companies(db: Session) -> None:
    """شركتا راس عيسى والسكر — بنفس الأسماء والرموز في تطبيق السائقين.

    تُضاف في كل إقلاع (idempotent) حتى تظهر في قوائم الموظفين والعمالء
    حتى لو كانت قاعدة البيانات تحتوي بالفعل على مستخدمين.
    """
    companies = (("RIIC", "راس عيسى"), ("YCSR", "السكر"))
    changed = False
    for code, name in companies:
        if not db.scalar(select(Company.id).where(Company.code == code)):
            db.add(Company(code=code, name=name, is_active=True))
            changed = True
        if not db.scalar(
            select(ReferenceOption.id).where(
                ReferenceOption.category == "company", ReferenceOption.value == name
            )
        ):
            db.add(ReferenceOption(category="company", value=name, is_active=True))
            changed = True
    if changed:
        db.commit()


def reset_admin_2fa_once(db: Session) -> None:
    """إعادة ضبط 2FA لحساب admin عند تغيير قيمة RESET_ADMIN_2FA.

    تُستخدم عند فقدان تطبيق المصادقة أو السر: ضع قيمة عشوائية في المتغير،
    وأعد النشر، ثم سيظهر QR من جديد عند الدخول التالي. تغيير القيمة لاحقاً
    يسمح بإعادة ضبط أخرى؛ تركها كما هي لا يُعيد الضبط.
    """
    token = os.environ.get("RESET_ADMIN_2FA", "").strip()
    if not token:
        return
    marker = db.get(AppSetting, "admin_2fa_reset_nonce")
    if marker and marker.value == token:
        return
    admin = db.scalar(select(User).where(User.username == "admin"))
    if admin:
        admin.totp_secret = None
        admin.totp_enabled = False
        admin.totp_last_step = None
        admin.totp_recovery = None
        admin.token_version = (admin.token_version or 0) + 1
        logger.warning("تمت إعادة ضبط التحقق بخطوتين لحساب admin بطلب من المشغّل.")
    if marker is None:
        marker = AppSetting(key="admin_2fa_reset_nonce")
        db.add(marker)
    marker.value = token
    db.commit()


if __name__ == "__main__":
    Base.metadata.create_all(bind=engine)
    migrate_schema()
    db = SessionLocal()
    try:
        if seed_if_empty(db):
            print("Seed complete")
        else:
            print("Database already has users - seed skipped")
    finally:
        db.close()
