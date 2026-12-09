"""مزامنة الأجهزة: لقطة بيانات + عمليات محلية مؤجلة (Offline → Online)."""

import re
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.deps import get_current_user
from app.models.models import (
    Employee,
    EmployeeRequest,
    Notification,
    ReferenceOption,
    ServiceRecord,
    ServiceStatus,
    SyncOperation,
    User,
    UserRole,
    utcnow,
)
from app.services.records import log_action, next_service_number, serialize_service

router = APIRouter(prefix="/api/sync", tags=["sync"])


class SyncOperationIn(BaseModel):
    op_id: str = Field(min_length=8, max_length=120)
    kind: str = Field(min_length=3, max_length=50)
    entity_id: str | None = Field(default=None, max_length=100)
    payload: dict = Field(default_factory=dict)


class SyncBatchIn(BaseModel):
    operations: list[SyncOperationIn] = Field(default_factory=list, max_length=500)


def _values(db: Session, category: str) -> list[str]:
    return list(
        db.scalars(
            select(ReferenceOption.value).where(
                ReferenceOption.category == category, ReferenceOption.is_active.is_(True)
            ).order_by(ReferenceOption.value)
        ).all()
    )


@router.get("/snapshot")
def snapshot(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """بيانات تُخزَّن محلياً على الجهاز للعمل بدون إنترنت."""
    employees = db.scalars(
        select(Employee).where(Employee.is_active.is_(True)).order_by(Employee.name).limit(10000)
    ).all()
    if user.role == UserRole.barber:
        services = db.scalars(
            select(ServiceRecord).where(ServiceRecord.barber_id == user.id)
            .order_by(ServiceRecord.submitted_at.desc()).limit(1000)
        ).all()
    elif user.role in (UserRole.supervisor, UserRole.admin):
        services = db.scalars(
            select(ServiceRecord).order_by(ServiceRecord.submitted_at.desc()).limit(2000)
        ).all()
    else:
        services = []

    return {
        "version": 1,
        "built_at": utcnow().isoformat(),
        "employees": [
            {
                "id": e.id, "employee_code": e.employee_code, "name": e.name,
                "job_title": e.job_title, "department_name": e.department_name,
                "company_name": e.company_name, "phone": e.phone,
            }
            for e in employees
        ],
        "service_types": _values(db, "service_type") or ["حلاقة", "ذقن", "حلاقة وذقن", "عناية", "أخرى"],
        "departments": _values(db, "department"),
        "companies": _values(db, "company"),
        "services": [serialize_service(s) for s in services],
    }


def _parse_dt(value) -> datetime | None:
    if not value:
        return None
    try:
        return datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None


def _apply(db: Session, user: User, op: SyncOperationIn) -> str | None:
    """تطبيق عملية واحدة. يُرجع entity_id أو يرفض برفع HTTPException."""
    payload = op.payload or {}
    kind = op.kind

    if kind == "service.create":
        code = str(payload.get("employee_code") or "").strip()
        amount = float(payload.get("amount") or 0)
        if not code or amount < 0:
            raise HTTPException(400, "كود الموظف والمبلغ مطلوبان.")
        employee = db.scalar(select(Employee).where(Employee.employee_code == code))
        number = str(payload.get("service_number") or "").strip()
        if not number or db.scalar(select(ServiceRecord.id).where(ServiceRecord.service_number == number)):
            number = next_service_number(db, user.barber_code or user.username)
        record = ServiceRecord(
            service_number=number,
            barber_id=user.id,
            barber_code_snapshot=user.barber_code or user.username[:10].upper(),
            barber_name_snapshot=user.full_name,
            employee_id=employee.id if employee else None,
            employee_code=code,
            employee_name_snapshot=employee.name if employee else payload.get("employee_name"),
            department_snapshot=employee.department_name if employee else payload.get("department"),
            company_snapshot=employee.company_name if employee else payload.get("company"),
            service_type=str(payload.get("service_type") or "حلاقة")[:100],
            amount=round(amount, 2),
            note=payload.get("note"),
            status=ServiceStatus.pending,
            needs_review=employee is None,
            submitted_at=_parse_dt(payload.get("submitted_at")) or utcnow(),
        )
        db.add(record)
        db.flush()
        if employee is None:
            db.add(EmployeeRequest(
                service_id=record.id, created_by=user.id, employee_code=code,
                name=str(payload.get("employee_name") or "موظف جديد")[:200],
                department=payload.get("department"), company=payload.get("company"),
                note=payload.get("note"), status="pending",
            ))
        for manager in db.scalars(
            select(User).where(User.role.in_((UserRole.supervisor, UserRole.admin)), User.is_active.is_(True))
        ).all():
            db.add(Notification(
                user_id=manager.id, title="عملية حلاقة جديدة بانتظار الاعتماد",
                body=f"{user.full_name} أرسل العملية {number} للموظف {code} بمبلغ {record.amount:.2f}.",
                link="/approvals",
            ))
        log_action(db, user.id, "service_submitted_sync", "service_record", str(record.id))
        return str(record.id)

    if kind in ("service.update", "service.delete"):
        record = db.scalar(
            select(ServiceRecord).where(ServiceRecord.id == int(op.entity_id or 0))
        )
        if not record:
            raise HTTPException(404, "العملية غير موجودة.")
        if record.barber_id != user.id:
            raise HTTPException(403, "لا يمكنك تعديل عملية حلاق آخر.")
        if record.status != ServiceStatus.pending:
            raise HTTPException(400, "يمكن تعديل العمليات بانتظار الاعتماد فقط.")

        if kind == "service.delete":
            db.execute(
                EmployeeRequest.__table__.delete().where(EmployeeRequest.service_id == record.id)
            )
            db.delete(record)
            return str(record.id)

        code = str(payload.get("employee_code") or record.employee_code).strip()
        employee = db.scalar(select(Employee).where(Employee.employee_code == code))
        record.employee_code = code
        record.employee_id = employee.id if employee else None
        record.employee_name_snapshot = employee.name if employee else payload.get("employee_name")
        record.department_snapshot = employee.department_name if employee else payload.get("department")
        record.company_snapshot = employee.company_name if employee else payload.get("company")
        record.service_type = str(payload.get("service_type") or record.service_type)[:100]
        record.amount = round(float(payload.get("amount") or record.amount), 2)
        record.note = payload.get("note")
        record.needs_review = employee is None
        return str(record.id)

    if kind == "service.review":
        if user.role not in (UserRole.supervisor, UserRole.admin):
            raise HTTPException(403, "الاعتماد مخصّص للمدير فقط.")
        record = db.scalar(select(ServiceRecord).where(ServiceRecord.id == int(op.entity_id or 0)))
        if not record or record.status != ServiceStatus.pending:
            raise HTTPException(404, "العملية غير موجودة أو تمت مراجعتها.")
        status = payload.get("status")
        if status not in ("approved", "rejected"):
            raise HTTPException(400, "القرار غير صالح.")
        record.status = ServiceStatus.approved if status == "approved" else ServiceStatus.rejected
        record.decided_at = _parse_dt(payload.get("decided_at")) or utcnow()
        record.decided_by = user.id
        record.decided_note = payload.get("note")
        if status == "approved" and record.needs_review:
            employee = db.scalar(select(Employee).where(Employee.employee_code == record.employee_code))
            if not employee:
                employee = Employee(employee_code=record.employee_code, name=record.employee_name_snapshot or "موظف جديد")
                db.add(employee)
                db.flush()
            record.employee_id = employee.id
            record.needs_review = False
            for request in db.scalars(
                select(EmployeeRequest).where(EmployeeRequest.service_id == record.id, EmployeeRequest.status == "pending")
            ).all():
                request.status = "approved"
        db.add(Notification(
            user_id=record.barber_id,
            title="تم اعتماد العملية" if status == "approved" else "تم رفض العملية",
            body=f"العملية {record.service_number}: {status}.",
            link="/services",
        ))
        if status == "approved" and payload.get("notify_sms", True):
            from app.services import sms

            db.flush()
            sms.queue_for_service(db, record)
        return str(record.id)

    if kind == "employee.create":
        code = str(payload.get("employee_code") or "").strip()
        name = str(payload.get("name") or "").strip()
        if not code or not name:
            raise HTTPException(400, "الكود والاسم مطلوبان.")
        employee = db.scalar(select(Employee).where(Employee.employee_code == code))
        if employee:
            employee.name = name
            employee.phone = payload.get("phone")
            employee.department_name = payload.get("department")
            employee.company_name = payload.get("company")
            return str(employee.id)
        employee = Employee(
            employee_code=code, name=name, phone=payload.get("phone"),
            department_name=payload.get("department"), company_name=payload.get("company"),
            job_title=payload.get("job_title"),
        )
        db.add(employee)
        db.flush()
        return str(employee.id)

    raise HTTPException(400, "نوع العملية غير معروف.")


@router.post("/operations")
def apply_operations(
    batch: SyncBatchIn,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """تطبيق دفعة عمليات مؤجلة؛ كل عملية تُطبَّق مرة واحدة فقط."""
    applied = 0
    skipped = 0
    errors: list[dict] = []
    for op in batch.operations:
        if db.scalar(select(SyncOperation.id).where(SyncOperation.op_id == op.op_id)):
            skipped += 1
            continue
        try:
            with db.begin_nested():
                entity_id = _apply(db, user, op)
                db.add(SyncOperation(
                    op_id=op.op_id, user_id=user.id, kind=op.kind,
                    entity_id=entity_id, payload=op.payload,
                ))
            applied += 1
        except HTTPException as exc:
            errors.append({"op_id": op.op_id, "error": str(exc.detail)[:200]})
        except Exception as exc:
            errors.append({"op_id": op.op_id, "error": str(exc)[:200]})
    db.commit()
    if applied:
        from app.services import sms

        sms.process_outbox(db)
    return {"ok": True, "applied": applied, "skipped": skipped, "errors": errors}
