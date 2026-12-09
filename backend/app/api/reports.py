"""تقارير الصالون — بنفس آلية تقارير رحلات السائقين.

الفرق الجوهري: كل عملية حلاقة تُعامل كـ«رحلة» لها رقم، حالة، ومبلغ،
تُرسل للمدير للاعتماد، وتظهر في التقارير مع إمكانية التصفية والتصدير.
"""

from datetime import datetime, time, timedelta, timezone

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.deps import require_roles
from app.models.models import ServiceRecord, ServiceStatus, User, UserRole
from app.schemas.schemas import ServiceOut
from app.services.records import serialize_service

router = APIRouter(prefix="/api/admin/reports", tags=["reports"])

READERS = (UserRole.supervisor, UserRole.admin, UserRole.viewer)


def _parse_date(value: str | None, end: bool = False) -> datetime | None:
    if not value:
        return None
    try:
        day = datetime.strptime(value[:10], "%Y-%m-%d").date()
    except ValueError:
        return None
    return datetime.combine(day, time.max if end else time.min, tzinfo=timezone.utc)


def _filtered(
    db: Session,
    date_from: str | None,
    date_to: str | None,
    barber_code: str | None,
    status: str | None,
    service_type: str | None,
    employee_code: str | None,
):
    stmt = select(ServiceRecord)
    start = _parse_date(date_from)
    end = _parse_date(date_to, end=True)
    if start:
        stmt = stmt.where(ServiceRecord.submitted_at >= start)
    if end:
        stmt = stmt.where(ServiceRecord.submitted_at <= end)
    if barber_code:
        stmt = stmt.where(ServiceRecord.barber_code_snapshot == barber_code.strip())
    if status and status != "all":
        stmt = stmt.where(ServiceRecord.status == ServiceStatus(status))
    if service_type and service_type != "all":
        stmt = stmt.where(ServiceRecord.service_type == service_type.strip())
    if employee_code:
        like = f"%{employee_code.strip()}%"
        stmt = stmt.where(ServiceRecord.employee_code.like(like))
    return stmt


def _flatten(record: ServiceRecord) -> dict:
    return {
        "id": record.id,
        "service_number": record.service_number,
        "barber_code": record.barber_code_snapshot,
        "barber_name": record.barber_name_snapshot,
        "employee_code": record.employee_code,
        "employee_name": record.employee_name_snapshot,
        "department": record.department_snapshot,
        "company": record.company_snapshot,
        "service_type": record.service_type,
        "amount": round(float(record.amount or 0), 2),
        "status": record.status.value if hasattr(record.status, "value") else str(record.status),
        "needs_review": bool(record.needs_review),
        "note": record.note,
        "decided_note": record.decided_note,
        "submitted_at": record.submitted_at.isoformat() if record.submitted_at else None,
        "decided_at": record.decided_at.isoformat() if record.decided_at else None,
        "raw": serialize_service(record),
    }


@router.get("/services")
def report_services(
    response: Response,
    date_from: str | None = Query(default=None, alias="from"),
    date_to: str | None = Query(default=None, alias="to"),
    barber_code: str | None = None,
    status: str | None = None,
    service_type: str | None = None,
    employee_code: str | None = None,
    limit: int = Query(500, ge=1, le=2000),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db),
    user: User = Depends(require_roles(*READERS)),
):
    stmt = _filtered(db, date_from, date_to, barber_code, status, service_type, employee_code)
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(
        stmt.order_by(ServiceRecord.submitted_at.desc(), ServiceRecord.id.desc())
        .offset(offset)
        .limit(limit)
    ).all()
    response.headers["X-Total-Count"] = str(total)
    return [_flatten(r) for r in rows]


@router.get("/all")
def report_all(
    date_from: str | None = Query(default=None, alias="from"),
    date_to: str | None = Query(default=None, alias="to"),
    barber_code: str | None = None,
    status: str | None = None,
    service_type: str | None = None,
    employee_code: str | None = None,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles(*READERS)),
):
    """كل السجلات المطابقة للتصفية (للتصدير محلياً في الواجهة)."""
    stmt = _filtered(db, date_from, date_to, barber_code, status, service_type, employee_code)
    rows = db.scalars(
        stmt.order_by(ServiceRecord.submitted_at.desc(), ServiceRecord.id.desc()).limit(20000)
    ).all()
    return [_flatten(r) for r in rows]


@router.get("/summary")
def report_summary(
    date_from: str | None = Query(default=None, alias="from"),
    date_to: str | None = Query(default=None, alias="to"),
    barber_code: str | None = None,
    status: str | None = None,
    service_type: str | None = None,
    employee_code: str | None = None,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles(*READERS)),
):
    stmt = _filtered(db, date_from, date_to, barber_code, status, service_type, employee_code)
    rows = db.scalars(stmt).all()

    by_status: dict[str, dict] = {}
    by_barber: dict[str, dict] = {}
    by_type: dict[str, dict] = {}
    by_day: dict[str, dict] = {}
    total_amount = 0.0
    approved_amount = 0.0
    pending_amount = 0.0

    for record in rows:
        amount = round(float(record.amount or 0), 2)
        state = record.status.value if hasattr(record.status, "value") else str(record.status)
        total_amount += amount
        if state == "approved":
            approved_amount += amount
        elif state == "pending":
            pending_amount += amount

        slot = by_status.setdefault(state, {"status": state, "count": 0, "amount": 0.0})
        slot["count"] += 1
        slot["amount"] = round(slot["amount"] + amount, 2)

        key = record.barber_code_snapshot or "—"
        slot = by_barber.setdefault(
            key,
            {"barber_code": key, "barber_name": record.barber_name_snapshot or key,
             "count": 0, "amount": 0.0, "approved": 0},
        )
        slot["count"] += 1
        slot["amount"] = round(slot["amount"] + amount, 2)
        if state == "approved":
            slot["approved"] += 1

        key = record.service_type or "أخرى"
        slot = by_type.setdefault(key, {"service_type": key, "count": 0, "amount": 0.0})
        slot["count"] += 1
        slot["amount"] = round(slot["amount"] + amount, 2)

        day = record.submitted_at.astimezone(timezone(timedelta(hours=3))).strftime("%Y-%m-%d")
        slot = by_day.setdefault(day, {"day": day, "count": 0, "amount": 0.0})
        slot["count"] += 1
        slot["amount"] = round(slot["amount"] + amount, 2)

    return {
        "total_count": len(rows),
        "approved_count": by_status.get("approved", {}).get("count", 0),
        "pending_count": by_status.get("pending", {}).get("count", 0),
        "rejected_count": by_status.get("rejected", {}).get("count", 0),
        "total_amount": round(total_amount, 2),
        "approved_amount": round(approved_amount, 2),
        "pending_amount": round(pending_amount, 2),
        "unique_employees": len({r.employee_code for r in rows}),
        "by_status": sorted(by_status.values(), key=lambda x: x["status"]),
        "by_barber": sorted(by_barber.values(), key=lambda x: (-x["count"], x["barber_code"])),
        "by_type": sorted(by_type.values(), key=lambda x: -x["count"]),
        "by_day": sorted(by_day.values(), key=lambda x: x["day"]),
    }


@router.get("/barbers")
def report_barbers(db: Session = Depends(get_db), user: User = Depends(require_roles(*READERS))):
    rows = db.scalars(
        select(User).where(User.role == UserRole.barber).order_by(User.full_name)
    ).all()
    return [{"barber_code": u.barber_code or u.username, "barber_name": u.full_name} for u in rows]
