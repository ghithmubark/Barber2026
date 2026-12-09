"""واجهات الإدارة: الحلاقون، الموظفون، اعتماد العمليات، والإشعارات."""

from fastapi import APIRouter, Depends, File, HTTPException, Query, Response, UploadFile
from sqlalchemy import delete, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.deps import require_roles, require_permission_by_method
from app.core.security import hash_password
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
    AdminPermissionsUpdate,
    AdminUserCreate,
    AdminUserUpdate,
    BarberCreate,
    BarberUpdate,
    EmployeeCreate,
    EmployeeLookup,
    EmployeeRequestOut,
    EmployeeUpdate,
    NotificationOut,
    ServiceOut,
    ServiceReview,
)
from app.services.employees import import_employee_rows, parse_employee_rows
from app.services.records import (
    log_action,
    review_employee_request,
    review_service,
    serialize_service,
)

router = APIRouter(
    prefix="/api/admin", tags=["admin"],
    dependencies=[Depends(require_permission_by_method)],
)

MANAGERS = (UserRole.supervisor, UserRole.admin)
READERS = (UserRole.supervisor, UserRole.admin, UserRole.viewer)
MAX_UPLOAD_BYTES = 5 * 1024 * 1024


def _conflict(detail: str = "القيمة مستخدمة مسبقاً."):
    raise HTTPException(status_code=409, detail=detail)


def _not_found(detail: str = "العنصر غير موجود."):
    raise HTTPException(status_code=404, detail=detail)


def _user_out(user: User) -> dict:
    return {
        "id": user.id,
        "username": user.username,
        "full_name": user.full_name,
        "role": user.role.value if hasattr(user.role, "value") else str(user.role),
        "barber_code": user.barber_code,
        "company_code": user.company_code,
        "is_active": bool(user.is_active),
        "must_change_password": bool(user.must_change_password),
        "permissions": user.permissions,
        "totp_enabled": bool(user.totp_enabled),
    }


# ---------------- الحلاقون ----------------
@router.get("/barbers")
def list_barbers(
    db: Session = Depends(get_db), user: User = Depends(require_roles(*READERS))
):
    rows = db.scalars(select(User).where(User.role == UserRole.barber).order_by(User.full_name)).all()
    return [_user_out(u) for u in rows]


@router.post("/barbers", status_code=201)
def create_barber(
    payload: BarberCreate,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles(*MANAGERS)),
):
    if db.scalar(select(User.id).where(User.username == payload.username.strip())):
        _conflict("اسم المستخدم مستخدم مسبقاً.")
    if db.scalar(select(User.id).where(User.barber_code == payload.barber_code.strip())):
        _conflict("كود الحلاق مستخدم مسبقاً.")
    barber = User(
        username=payload.username.strip(),
        full_name=payload.full_name.strip(),
        password_hash=hash_password(payload.password),
        role=UserRole.barber,
        barber_code=payload.barber_code.strip(),
        company_code=payload.company_code or "SALON",
        must_change_password=True,
    )
    db.add(barber)
    log_action(db, user.id, "barber_created", "user", barber.username, {"barber_code": barber.barber_code})
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        _conflict()
    return _user_out(barber)


@router.put("/barbers/{user_id}")
def update_barber(
    user_id: str,
    payload: BarberUpdate,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles(*MANAGERS)),
):
    barber = db.get(User, user_id)
    if not barber or barber.role != UserRole.barber:
        _not_found("الحلاق غير موجود.")
    if payload.full_name is not None:
        barber.full_name = payload.full_name
    if payload.company_code is not None:
        barber.company_code = payload.company_code
    if payload.is_active is not None:
        barber.is_active = payload.is_active
        barber.token_version = (barber.token_version or 0) + 1
        db.execute(delete(Notification).where(Notification.user_id == barber.id))
    if payload.barber_code and payload.barber_code.strip() != barber.barber_code:
        if db.scalar(
            select(User.id).where(User.barber_code == payload.barber_code.strip(), User.id != user_id)
        ):
            _conflict("كود الحلاق مستخدم مسبقاً.")
        barber.barber_code = payload.barber_code.strip()
    if payload.new_password:
        barber.password_hash = hash_password(payload.new_password)
        barber.must_change_password = True
        barber.token_version = (barber.token_version or 0) + 1
    log_action(db, user.id, "barber_updated", "user", user_id)
    db.commit()
    return _user_out(barber)


@router.delete("/barbers/{user_id}")
def delete_barber(
    user_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles(UserRole.admin)),
):
    barber = db.get(User, user_id)
    if not barber or barber.role != UserRole.barber:
        _not_found("الحلاق غير موجود.")
    if db.scalar(select(ServiceRecord.id).where(ServiceRecord.barber_id == user_id).limit(1)):
        barber.is_active = False
        barber.token_version = (barber.token_version or 0) + 1
        db.commit()
        return {"ok": True, "deactivated": True}
    db.delete(barber)
    db.commit()
    return {"ok": True, "deactivated": False}


# ---------------- المستخدمون ----------------
@router.get("/users")
def list_users(db: Session = Depends(get_db), user: User = Depends(require_roles(*READERS))):
    rows = db.scalars(select(User).order_by(User.role, User.full_name)).all()
    return [_user_out(u) for u in rows]


@router.post("/users", status_code=201)
def create_user(
    payload: AdminUserCreate,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles(UserRole.admin)),
):
    if db.scalar(select(User.id).where(User.username == payload.username.strip())):
        _conflict("اسم المستخدم مستخدم مسبقاً.")
    account = User(
        username=payload.username.strip(),
        full_name=payload.full_name.strip(),
        password_hash=hash_password(payload.password),
        role=UserRole(payload.role),
        company_code=payload.company_code or "SALON",
        permissions=payload.permissions,
        must_change_password=True,
    )
    db.add(account)
    log_action(db, user.id, "user_created", "user", account.username, {"role": account.role.value})
    db.commit()
    return _user_out(account)


@router.put("/users/{user_id}")
def update_user(
    user_id: str,
    payload: AdminUserUpdate,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles(UserRole.admin)),
):
    target = db.get(User, user_id)
    if not target:
        _not_found("المستخدم غير موجود.")
    if payload.full_name is not None:
        target.full_name = payload.full_name
    if payload.company_code is not None:
        target.company_code = payload.company_code
    if payload.role and payload.role in ("supervisor", "admin", "viewer"):
        target.role = UserRole(payload.role)
    if payload.permissions is not None:
        target.permissions = payload.permissions
    if payload.is_active is not None:
        target.is_active = payload.is_active
        target.token_version = (target.token_version or 0) + 1
    if payload.new_password:
        target.password_hash = hash_password(payload.new_password)
        target.must_change_password = True
        target.token_version = (target.token_version or 0) + 1
    log_action(db, user.id, "user_updated", "user", user_id)
    db.commit()
    return _user_out(target)


@router.put("/users/{user_id}/permissions")
def update_permissions(
    user_id: str,
    payload: AdminPermissionsUpdate,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles(UserRole.admin)),
):
    target = db.get(User, user_id)
    if not target:
        _not_found("المستخدم غير موجود.")
    current = dict(target.permissions or {})
    for key, value in payload.model_dump(exclude_none=True).items():
        current[key] = bool(value)
    target.permissions = current
    db.commit()
    return _user_out(target)


@router.post("/users/{user_id}/reset-2fa")
def reset_2fa(
    user_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles(UserRole.admin)),
):
    target = db.get(User, user_id)
    if not target:
        _not_found("المستخدم غير موجود.")
    target.totp_secret = None
    target.totp_enabled = False
    target.totp_last_step = None
    target.totp_recovery = None
    target.token_version = (target.token_version or 0) + 1
    db.commit()
    return {"ok": True, "username": target.username}


@router.delete("/users/{user_id}")
def delete_user(
    user_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles(UserRole.admin)),
):
    target = db.get(User, user_id)
    if not target:
        _not_found("المستخدم غير موجود.")
    if target.id == user.id:
        _conflict("لا يمكنك حذف حسابك.")
    if target.role == UserRole.admin:
        admins = db.scalar(select(func.count()).select_from(User).where(User.role == UserRole.admin)) or 0
        if admins <= 1:
            _conflict("لا يمكن حذف آخر مدير.")
    try:
        db.delete(target)
        db.commit()
    except IntegrityError:
        db.rollback()
        target.is_active = False
        target.token_version = (target.token_version or 0) + 1
        db.commit()
        return {"ok": True, "deactivated": True}
    return {"ok": True, "deactivated": False}


# ---------------- الموظفون ----------------
@router.get("/employees")
def list_employees(
    search: str | None = None,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles(*READERS)),
):
    stmt = select(Employee)
    if search:
        like = f"%{search.strip()}%"
        stmt = stmt.where(
            or_(Employee.employee_code.like(like), Employee.name.like(like),
                Employee.department_name.like(like), Employee.company_name.like(like),
                Employee.phone.like(like), Employee.job_title.like(like))
        )
    rows = db.scalars(stmt.order_by(Employee.name).limit(5000)).all()
    return [
        {
            "id": r.id,
            "employee_code": r.employee_code,
            "name": r.name,
            "job_title": r.job_title,
            "department_name": r.department_name,
            "company_name": r.company_name,
            "phone": r.phone,
            "gender": r.gender,
            "is_active": bool(r.is_active),
        }
        for r in rows
    ]


@router.post("/employees", status_code=201)
def create_employee(
    payload: EmployeeCreate,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles(*MANAGERS)),
):
    if db.scalar(select(Employee.id).where(Employee.employee_code == payload.employee_code.strip())):
        _conflict("كود الموظف مستخدم مسبقاً.")
    employee = Employee(
        employee_code=payload.employee_code.strip(),
        name=payload.name.strip(),
        job_title=payload.job_title,
        department_name=payload.department_name,
        company_name=payload.company_name,
        phone=payload.phone,
        gender=payload.gender,
        is_active=payload.is_active,
    )
    db.add(employee)
    db.commit()
    return {"id": employee.id, "employee_code": employee.employee_code, "name": employee.name}


@router.put("/employees/{employee_id}")
def update_employee(
    employee_id: int,
    payload: EmployeeUpdate,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles(*MANAGERS)),
):
    employee = db.get(Employee, employee_id)
    if not employee:
        _not_found("الموظف غير موجود.")
    data = payload.model_dump(exclude_none=True)
    if "employee_code" in data:
        code = str(data["employee_code"]).strip()
        if db.scalar(select(Employee.id).where(Employee.employee_code == code, Employee.id != employee_id)):
            _conflict("كود الموظف مستخدم مسبقاً.")
        data["employee_code"] = code
    for key, value in data.items():
        setattr(employee, key, value)
    db.commit()
    return {"ok": True, "id": employee.id}


@router.delete("/employees/{employee_id}")
def delete_employee(
    employee_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles(UserRole.admin)),
):
    employee = db.get(Employee, employee_id)
    if not employee:
        _not_found("الموظف غير موجود.")
    if db.scalar(select(ServiceRecord.id).where(ServiceRecord.employee_id == employee_id).limit(1)):
        employee.is_active = False
    else:
        db.delete(employee)
    db.commit()
    return {"ok": True}


@router.post("/employees/import")
async def import_employees(
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    user: User = Depends(require_roles(*MANAGERS)),
):
    data = await file.read(MAX_UPLOAD_BYTES + 1)
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="الملف كبير جداً (5 ميجابايت كحد أقصى).")
    rows = parse_employee_rows(data, file.filename or "")
    result = import_employee_rows(db, rows)
    log_action(db, user.id, "employees_imported", "employee", "batch", result)
    return {"ok": True, **result}


@router.get("/options")
def options(db: Session = Depends(get_db), user: User = Depends(require_roles(*READERS))):
    def values(category: str) -> list[str]:
        return list(
            db.scalars(
                select(ReferenceOption.value).where(
                    ReferenceOption.category == category, ReferenceOption.is_active.is_(True)
                ).order_by(ReferenceOption.value)
            ).all()
        )

    return {
        "service_types": values("service_type") or ["حلاقة", "ذقن", "حلاقة وذقن", "عناية", "أخرى"],
        "departments": values("department") or [],
        "companies": values("company") or [],
        "job_titles": values("job_title") or [],
    }


# ---------------- الاعتماد ----------------
@router.get("/pending")
def pending_services(
    db: Session = Depends(get_db), user: User = Depends(require_roles(*MANAGERS))
):
    rows = db.scalars(
        select(ServiceRecord)
        .where(ServiceRecord.status == ServiceStatus.pending)
        .order_by(ServiceRecord.submitted_at.asc())
        .limit(1000)
    ).all()
    return [ServiceOut.model_validate(serialize_service(r)) for r in rows]


@router.post("/services/{service_id}/review")
def review(
    service_id: int,
    payload: ServiceReview,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles(*MANAGERS)),
):
    record = review_service(db, user, service_id, payload.status, payload.note)
    return {"ok": True, "status": record.status.value, "service_number": record.service_number}


@router.get("/new-employees", response_model=list[EmployeeRequestOut])
def new_employees(db: Session = Depends(get_db), user: User = Depends(require_roles(*MANAGERS))):
    rows = db.scalars(
        select(EmployeeRequest)
        .where(EmployeeRequest.status == "pending")
        .order_by(EmployeeRequest.created_at.desc())
        .limit(500)
    ).all()
    return [EmployeeRequestOut.model_validate(r) for r in rows]


@router.post("/new-employees/{request_id}/review")
def review_new_employee(
    request_id: int,
    payload: ServiceReview,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles(*MANAGERS)),
):
    row = review_employee_request(db, user, request_id, payload.status)
    return {"ok": True, "status": row.status}


# ---------------- الإشعارات ----------------
@router.get("/notifications", response_model=list[NotificationOut])
def notifications(db: Session = Depends(get_db), user: User = Depends(require_roles(*MANAGERS))):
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
    user: User = Depends(require_roles(*MANAGERS)),
):
    row = db.scalar(
        select(Notification).where(Notification.id == notification_id, Notification.user_id == user.id)
    )
    if not row:
        _not_found("الإشعار غير موجود.")
    row.read_at = utcnow()
    db.commit()
    return {"ok": True}
