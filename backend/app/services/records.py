"""منطق عمليات الحلاقة: الترقيم، الإنشاء، الاعتماد، والإشعارات."""

import re
from datetime import datetime, timezone

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models.models import (
    AuditLog,
    Employee,
    EmployeeRequest,
    Notification,
    ServiceRecord,
    ServiceStatus,
    User,
    UserRole,
    utcnow,
)
from app.schemas.schemas import ServiceCreate

MANAGER_ROLES = (UserRole.supervisor, UserRole.admin)


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def log_action(
    db: Session,
    user_id: str | None,
    action: str,
    entity_type: str,
    entity_id: str,
    details: dict | None = None,
) -> None:
    db.add(
        AuditLog(
            user_id=user_id,
            action=action,
            entity_type=entity_type,
            entity_id=str(entity_id),
            details=details,
        )
    )


def notify(
    db: Session, user_id: str, title: str, body: str, link: str | None = None
) -> None:
    db.add(Notification(user_id=user_id, title=title, body=body, link=link))


def notify_managers(
    db: Session, title: str, body: str, link: str | None = None
) -> None:
    users = db.scalars(
        select(User).where(User.role.in_(MANAGER_ROLES), User.is_active.is_(True))
    ).all()
    for manager in users:
        notify(db, manager.id, title, body, link)


def _segment(value: str | None) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9]", "", (value or "").upper())
    return (cleaned or "NA")[:10]


def next_service_number(db: Session, barber_code: str, when: datetime | None = None) -> str:
    moment = when or now_utc()
    day = moment.astimezone(timezone.utc).strftime("%Y%m%d")
    prefix = f"SRV-{_segment(barber_code)}-{day}-"
    latest = db.scalar(
        select(func.max(ServiceRecord.service_number)).where(
            ServiceRecord.service_number.like(prefix + "%")
        )
    )
    tail = 0
    if latest:
        match = re.search(r"(\d+)$", latest)
        if match:
            tail = int(match.group(1))
    return f"{prefix}{tail + 1:03d}"


def serialize_service(record: ServiceRecord) -> dict:
    return {
        "id": record.id,
        "service_number": record.service_number,
        "barber_id": record.barber_id,
        "barber_code_snapshot": record.barber_code_snapshot,
        "barber_name_snapshot": record.barber_name_snapshot,
        "employee_id": record.employee_id,
        "employee_code": record.employee_code,
        "employee_name_snapshot": record.employee_name_snapshot,
        "department_snapshot": record.department_snapshot,
        "company_snapshot": record.company_snapshot,
        "service_type": record.service_type,
        "amount": round(float(record.amount or 0), 2),
        "note": record.note,
        "status": record.status.value if hasattr(record.status, "value") else str(record.status),
        "needs_review": bool(record.needs_review),
        "submitted_at": record.submitted_at,
        "decided_at": record.decided_at,
        "decided_note": record.decided_note,
    }


def create_service(db: Session, user: User, payload: ServiceCreate) -> ServiceRecord:
    """الحلاق يُدخل كود الموظف والمبلغ → سجل بانتظار اعتماد المدير."""
    if user.role != UserRole.barber:
        from fastapi import HTTPException

        raise HTTPException(status_code=403, detail="هذه العملية مخصصة للحلاقين فقط.")

    code = (payload.employee_code or "").strip()
    if not code:
        from fastapi import HTTPException

        raise HTTPException(status_code=400, detail="كود الموظف مطلوب.")

    employee = db.scalar(select(Employee).where(Employee.employee_code == code))
    needs_review = employee is None
    service_number = (payload.service_number or "").strip() or next_service_number(
        db, user.barber_code or user.username
    )
    if db.scalar(select(ServiceRecord.id).where(ServiceRecord.service_number == service_number)):
        service_number = next_service_number(db, user.barber_code or user.username)
    record = ServiceRecord(
        service_number=service_number,
        barber_id=user.id,
        barber_code_snapshot=user.barber_code or user.username[:10].upper(),
        barber_name_snapshot=user.full_name,
        employee_id=employee.id if employee else None,
        employee_code=code,
        employee_name_snapshot=employee.name if employee else (payload.employee_name or None),
        department_snapshot=employee.department_name if employee else (payload.department or None),
        company_snapshot=employee.company_name if employee else (payload.company or None),
        service_type=(payload.service_type or "حلاقة").strip() or "حلاقة",
        amount=round(float(payload.amount), 2),
        note=payload.note,
        status=ServiceStatus.pending,
        needs_review=needs_review,
        submitted_at=utcnow(),
    )
    db.add(record)
    db.flush()

    if needs_review:
        db.add(
            EmployeeRequest(
                service_id=record.id,
                created_by=user.id,
                employee_code=code,
                name=(payload.employee_name or "موظف جديد").strip(),
                job_title=None,
                department=payload.department,
                company=payload.company,
                note=payload.note,
                status="pending",
            )
        )

    notify_managers(
        db,
        "عملية حلاقة جديدة بانتظار الاعتماد",
        f"{user.full_name} أضاف عملية ({record.service_number}) للموظف {code} بمبلغ {record.amount:.2f}.",
        "/approvals",
    )
    log_action(
        db,
        user.id,
        "service_submitted",
        "service_record",
        str(record.id),
        {"service_number": record.service_number, "employee_code": code, "amount": record.amount},
    )
    db.commit()
    db.refresh(record)
    return record


def review_service(
    db: Session,
    manager: User,
    record_id: int,
    status: str,
    note: str | None = None,
    notify_sms: bool = True,
) -> ServiceRecord:
    record = db.get(ServiceRecord, record_id)
    if not record:
        from fastapi import HTTPException

        raise HTTPException(status_code=404, detail="العملية غير موجودة.")

    if record.status != ServiceStatus.pending:
        from fastapi import HTTPException

        raise HTTPException(status_code=400, detail="تمت مراجعة هذه العملية مسبقاً.")

    if status not in ("approved", "rejected"):
        from fastapi import HTTPException

        raise HTTPException(status_code=400, detail="القرار غير صالح.")

    record.status = ServiceStatus.approved if status == "approved" else ServiceStatus.rejected
    record.decided_at = utcnow()
    record.decided_by = manager.id
    record.decided_note = note

    if status == "approved" and record.needs_review:
        request = db.scalar(
            select(EmployeeRequest).where(
                EmployeeRequest.service_id == record.id,
                EmployeeRequest.status == "pending",
            )
        )
        employee = db.scalar(select(Employee).where(Employee.employee_code == record.employee_code))
        if not employee and request:
            employee = Employee(
                employee_code=request.employee_code,
                name=request.name,
                job_title=request.job_title,
                department_name=request.department,
                company_name=request.company,
            )
            db.add(employee)
            db.flush()
        if employee:
            record.employee_id = employee.id
        if request:
            request.status = "approved"
            record.needs_review = False
    elif status == "rejected":
        requests = db.scalars(
            select(EmployeeRequest).where(
                EmployeeRequest.service_id == record.id,
                EmployeeRequest.status == "pending",
            )
        ).all()
        for request in requests:
            request.status = "rejected"

    notify(
        db,
        record.barber_id,
        "تم اعتماد العملية" if status == "approved" else "تم رفض العملية",
        f"العملية {record.service_number} للموظف {record.employee_code} "
        + ("اعتمدها" if status == "approved" else "رفضها")
        + f" {manager.full_name}.",
        "/services",
    )
    log_action(
        db,
        manager.id,
        "service_reviewed",
        "service_record",
        str(record.id),
        {"status": status, "service_number": record.service_number, "note": note},
    )
    sms_queued = None
    if status == "approved" and notify_sms:
        from app.services import sms

        db.flush()
        message = sms.queue_for_service(db, record)
        sms_queued = message.id if message else None
    db.commit()
    if sms_queued is not None:
        from app.services import sms

        sms.process_outbox(db)
    db.refresh(record)
    return record


def review_employee_request(
    db: Session, manager: User, request_id: int, status: str
) -> EmployeeRequest:
    request = db.get(EmployeeRequest, request_id)
    if not request:
        from fastapi import HTTPException

        raise HTTPException(status_code=404, detail="الطلب غير موجود.")
    if request.status != "pending":
        from fastapi import HTTPException

        raise HTTPException(status_code=400, detail="تمت مراجعة هذا الطلب مسبقاً.")
    if status not in ("approved", "rejected"):
        from fastapi import HTTPException

        raise HTTPException(status_code=400, detail="القرار غير صالح.")

    request.status = status
    if status == "approved":
        employee = db.scalar(
            select(Employee).where(Employee.employee_code == request.employee_code)
        )
        if not employee:
            employee = Employee(
                employee_code=request.employee_code,
                name=request.name,
                job_title=request.job_title,
                department_name=request.department,
                company_name=request.company,
            )
            db.add(employee)
            db.flush()
        services = db.scalars(
            select(ServiceRecord).where(ServiceRecord.id == request.service_id)
        ).all()
        for service in services:
            service.employee_id = employee.id
            service.needs_review = False

    log_action(
        db,
        manager.id,
        "employee_request_reviewed",
        "employee_request",
        str(request.id),
        {"status": status, "employee_code": request.employee_code},
    )
    db.commit()
    db.refresh(request)
    return request
