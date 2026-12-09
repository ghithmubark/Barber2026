"""واجهات الحلاق: إدخال العمليات وإرسالها للاعتماد."""

from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import delete, func, or_, select
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.deps import require_roles
from app.models.models import (
    Employee,
    EmployeeRequest,
    Notification,
    ReferenceOption,
    ServiceRecord,
    ServiceStatus,
    User,
    UserRole,
    utcnow,
)
from app.schemas.schemas import (
    DashboardOut,
    EmployeeLookup,
    NotificationOut,
    ServiceCreate,
    ServiceOut,
    ServiceUpdate,
)
from app.services.records import create_service, serialize_service

router = APIRouter(prefix="/api/barber", tags=["barber"])

BARBER = (UserRole.barber,)


def _my_service_or_404(db: Session, user: User, service_id: int) -> ServiceRecord:
    record = db.scalar(
        select(ServiceRecord).where(ServiceRecord.id == service_id, ServiceRecord.barber_id == user.id)
    )
    if not record:
        raise HTTPException(status_code=404, detail="العملية غير موجودة.")
    return record


@router.get("/dashboard", response_model=DashboardOut)
def dashboard(db: Session = Depends(get_db), user: User = Depends(require_roles(*BARBER))):
    today = utcnow().replace(hour=0, minute=0, second=0, microsecond=0)
    mine = select(ServiceRecord).where(ServiceRecord.barber_id == user.id)
    today_count = db.scalar(
        select(func.count()).select_from(ServiceRecord).where(
            ServiceRecord.barber_id == user.id, ServiceRecord.submitted_at >= today
        )
    ) or 0
    today_amount = db.scalar(
        select(func.coalesce(func.sum(ServiceRecord.amount), 0)).where(
            ServiceRecord.barber_id == user.id, ServiceRecord.submitted_at >= today
        )
    ) or 0
    pending = db.scalar(
        select(func.count()).select_from(ServiceRecord).where(
            ServiceRecord.barber_id == user.id, ServiceRecord.status == ServiceStatus.pending
        )
    ) or 0
    approved = db.scalar(
        select(func.count()).select_from(ServiceRecord).where(
            ServiceRecord.barber_id == user.id, ServiceRecord.status == ServiceStatus.approved
        )
    ) or 0
    rejected = db.scalar(
        select(func.count()).select_from(ServiceRecord).where(
            ServiceRecord.barber_id == user.id, ServiceRecord.status == ServiceStatus.rejected
        )
    ) or 0
    recent = db.scalars(mine.order_by(ServiceRecord.submitted_at.desc()).limit(8)).all()
    return DashboardOut(
        stats={
            "today_count": int(today_count),
            "today_amount": round(float(today_amount), 2),
            "pending": int(pending),
            "approved": int(approved),
            "rejected": int(rejected),
        },
        recent=[ServiceOut.model_validate(serialize_service(r)) for r in recent],
        pending_count=int(pending),
    )


@router.get("/employees", response_model=list[EmployeeLookup])
def list_employees(
    search: str | None = None,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles(*BARBER)),
):
    stmt = select(Employee).where(Employee.is_active.is_(True))
    if search:
        like = f"%{search.strip()}%"
        stmt = stmt.where(
            or_(Employee.employee_code.like(like), Employee.name.like(like))
        )
    rows = db.scalars(stmt.order_by(Employee.name).limit(1000)).all()
    return [EmployeeLookup.model_validate(r) for r in rows]


@router.get("/employees/search", response_model=EmployeeLookup)
def search_employee(
    code: str = Query(min_length=1, max_length=50),
    db: Session = Depends(get_db),
    user: User = Depends(require_roles(*BARBER)),
):
    employee = db.scalar(select(Employee).where(Employee.employee_code == code.strip()))
    if not employee:
        raise HTTPException(status_code=404, detail="لا يوجد موظف بهذا الكود.")
    return EmployeeLookup.model_validate(employee)


@router.get("/options")
def options(db: Session = Depends(get_db), user: User = Depends(require_roles(*BARBER))):
    def values(category: str) -> list[str]:
        return list(
            db.scalars(
                select(ReferenceOption.value).where(
                    ReferenceOption.category == category, ReferenceOption.is_active.is_(True)
                ).order_by(ReferenceOption.value)
            ).all()
        )

    base = ["حلاقة", "ذقن", "حلاقة وذقن", "عناية", "أخرى"]
    types = values("service_type") or base
    return {
        "service_types": types,
        "departments": values("department"),
        "companies": values("company"),
    }


@router.get("/services", response_model=list[ServiceOut])
def my_services(
    limit: int = Query(500, ge=1, le=2000),
    db: Session = Depends(get_db),
    user: User = Depends(require_roles(*BARBER)),
):
    records = db.scalars(
        select(ServiceRecord)
        .where(ServiceRecord.barber_id == user.id)
        .order_by(ServiceRecord.submitted_at.desc())
        .limit(limit)
    ).all()
    return [ServiceOut.model_validate(serialize_service(r)) for r in records]


@router.get("/services/{service_id}", response_model=ServiceOut)
def get_service(
    service_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles(*BARBER)),
):
    return ServiceOut.model_validate(serialize_service(_my_service_or_404(db, user, service_id)))


@router.post("/services", response_model=ServiceOut, status_code=201)
def add_service(
    payload: ServiceCreate,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles(*BARBER)),
):
    record = create_service(db, user, payload)
    return ServiceOut.model_validate(serialize_service(record))


@router.put("/services/{service_id}", response_model=ServiceOut)
def edit_service(
    service_id: int,
    payload: ServiceUpdate,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles(*BARBER)),
):
    record = _my_service_or_404(db, user, service_id)
    if record.status != ServiceStatus.pending:
        raise HTTPException(status_code=400, detail="يمكن تعديل العمليات بانتظار الاعتماد فقط.")
    if payload.employee_code is not None:
        code = payload.employee_code.strip()
        if not code:
            raise HTTPException(status_code=400, detail="كود الموظف مطلوب.")
        employee = db.scalar(select(Employee).where(Employee.employee_code == code))
        record.employee_code = code
        record.employee_id = employee.id if employee else None
        record.employee_name_snapshot = employee.name if employee else None
        record.department_snapshot = employee.department_name if employee else None
        record.company_snapshot = employee.company_name if employee else None
        record.needs_review = employee is None
    if payload.amount is not None:
        record.amount = round(float(payload.amount), 2)
    if payload.service_type is not None:
        record.service_type = payload.service_type
    if payload.note is not None:
        record.note = payload.note
    db.commit()
    db.refresh(record)
    return ServiceOut.model_validate(serialize_service(record))


@router.delete("/services/{service_id}")
def remove_service(
    service_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles(*BARBER)),
):
    record = _my_service_or_404(db, user, service_id)
    if record.status != ServiceStatus.pending:
        raise HTTPException(status_code=400, detail="يمكن حذف العمليات بانتظار الاعتماد فقط.")
    db.execute(delete(EmployeeRequest).where(EmployeeRequest.service_id == record.id))
    db.delete(record)
    db.commit()
    return {"ok": True}


@router.get("/notifications", response_model=list[NotificationOut])
def notifications(
    db: Session = Depends(get_db), user: User = Depends(require_roles(*BARBER))
):
    rows = db.scalars(
        select(Notification)
        .where(Notification.user_id == user.id)
        .order_by(Notification.created_at.desc())
        .limit(50)
    ).all()
    return [NotificationOut.model_validate(r) for r in rows]


@router.post("/notifications/{notification_id}/read")
def read_notification(
    notification_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles(*BARBER)),
):
    row = db.scalar(
        select(Notification).where(Notification.id == notification_id, Notification.user_id == user.id)
    )
    if not row:
        raise HTTPException(status_code=404, detail="الإشعار غير موجود.")
    row.read_at = utcnow()
    db.commit()
    return {"ok": True}
