"""مخططات الطلبات والاستجابات (Pydantic)."""

import re
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field, field_validator

_COMMON_PASSWORDS = {
    "password", "1234567890", "123456789", "admin12345", " Barber@12345",
    "Admin@12345", "Manager@12345", "Barber@12345", "Viewer@12345",
}
_PASSWORD_RULE = "كلمة المرور يجب أن تكون 10 أحرف على الأقل وتحتوي حروفاً وأرقاماً."


def validate_password(value: str) -> str:
    if len(value) < 10 or not re.search(r"[A-Za-z\u0600-\u06FF]", value) or not re.search(r"\d", value):
        raise ValueError(_PASSWORD_RULE)
    if value in _COMMON_PASSWORDS or len(set(value)) < 4:
        raise ValueError(_PASSWORD_RULE)
    return value


class ORMModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# ---------------- المصادقة ----------------
class LoginRequest(BaseModel):
    username: str = Field(min_length=1, max_length=100)
    password: str = Field(min_length=1, max_length=200)
    totp_code: str | None = Field(default=None, max_length=32)


class RefreshRequest(BaseModel):
    refresh_token: str | None = None


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(min_length=1, max_length=200)
    new_password: str = Field(min_length=10, max_length=200)

    @field_validator("new_password")
    @classmethod
    def _password(cls, v: str) -> str:
        return validate_password(v)


class AdminRecoveryRequest(BaseModel):
    username: str = Field(min_length=3, max_length=100)
    new_password: str = Field(min_length=10, max_length=200)
    recovery_key: str = Field(min_length=1, max_length=200)

    @field_validator("new_password")
    @classmethod
    def _password(cls, v: str) -> str:
        return validate_password(v)


class UserOut(ORMModel):
    id: str
    username: str
    full_name: str
    role: str
    barber_code: str | None = None
    company_code: str = "SALON"
    company_name: str | None = None
    must_change_password: bool = False
    permissions: dict | None = None
    is_active: bool = True
    totp_enabled: bool = False


class TokenResponse(BaseModel):
    access_token: str | None = None
    refresh_token: str | None = None
    token_type: str = "bearer"
    user: UserOut | None = None
    csrf_token: str | None = None
    totp_required: bool = False
    totp_setup_required: bool = False
    totp_secret: str | None = None
    totp_uri: str | None = None
    totp_recovery_codes: list[str] | None = None


# ---------------- الموظفون ----------------
class EmployeeLookup(ORMModel):
    id: int
    employee_code: str
    name: str
    job_title: str | None = None
    department_name: str | None = None
    company_name: str | None = None
    phone: str | None = None
    gender: str | None = None
    is_active: bool = True


class EmployeeCreate(BaseModel):
    employee_code: str = Field(min_length=1, max_length=50)
    name: str = Field(min_length=2, max_length=200)
    job_title: str | None = Field(default=None, max_length=200)
    department_name: str | None = Field(default=None, max_length=200)
    company_name: str | None = Field(default=None, max_length=200)
    phone: str | None = Field(default=None, max_length=50)
    gender: str | None = Field(default=None, max_length=30)
    is_active: bool = True


class EmployeeUpdate(BaseModel):
    employee_code: str | None = Field(default=None, max_length=50)
    name: str | None = Field(default=None, max_length=200)
    job_title: str | None = None
    department_name: str | None = None
    company_name: str | None = None
    phone: str | None = None
    gender: str | None = None
    is_active: bool | None = None


# ---------------- الحلاقون والمستخدمون ----------------
class BarberCreate(BaseModel):
    username: str = Field(min_length=3, max_length=100)
    full_name: str = Field(min_length=2, max_length=200)
    password: str = Field(min_length=10, max_length=200)
    barber_code: str = Field(min_length=1, max_length=50)
    company_code: str = "SALON"

    @field_validator("password")
    @classmethod
    def _password(cls, v: str) -> str:
        return validate_password(v)


class BarberUpdate(BaseModel):
    full_name: str | None = None
    barber_code: str | None = Field(default=None, max_length=50)
    company_code: str | None = None
    is_active: bool | None = None
    new_password: str | None = None

    @field_validator("new_password")
    @classmethod
    def _password(cls, v: str | None) -> str | None:
        return validate_password(v) if v else v


class AdminUserCreate(BaseModel):
    username: str = Field(min_length=3, max_length=100)
    full_name: str = Field(min_length=2, max_length=200)
    password: str = Field(min_length=10, max_length=200)
    role: str = "supervisor"
    company_code: str = "SALON"
    permissions: dict | None = None

    @field_validator("password")
    @classmethod
    def _password(cls, v: str) -> str:
        return validate_password(v)

    @field_validator("role")
    @classmethod
    def _role(cls, v: str) -> str:
        if v not in ("supervisor", "admin", "viewer"):
            raise ValueError("الدور يجب أن يكون supervisor أو admin أو viewer.")
        return v


class AdminUserUpdate(BaseModel):
    full_name: str | None = None
    role: str | None = None
    company_code: str | None = None
    is_active: bool | None = None
    new_password: str | None = None
    permissions: dict | None = None

    @field_validator("new_password")
    @classmethod
    def _password(cls, v: str | None) -> str | None:
        return validate_password(v) if v else v


class AdminPermissionsUpdate(BaseModel):
    view: bool | None = None
    add: bool | None = None
    edit: bool | None = None
    delete: bool | None = None


# ---------------- الخدمات ----------------
class ServiceCreate(BaseModel):
    employee_code: str = Field(min_length=1, max_length=50)
    amount: float = Field(ge=0, le=10_000_000)
    service_number: str | None = Field(default=None, max_length=150)
    service_type: str = Field(default="حلاقة", max_length=100)
    note: str | None = Field(default=None, max_length=1000)
    employee_name: str | None = Field(default=None, max_length=200)
    department: str | None = Field(default=None, max_length=200)
    company: str | None = Field(default=None, max_length=200)


class ServiceOut(ORMModel):
    id: int
    service_number: str
    barber_id: str
    barber_code_snapshot: str
    barber_name_snapshot: str
    employee_id: int | None = None
    employee_code: str
    employee_name_snapshot: str | None = None
    department_snapshot: str | None = None
    company_snapshot: str | None = None
    service_type: str
    amount: float
    note: str | None = None
    status: str
    needs_review: bool = False
    submitted_at: datetime
    decided_at: datetime | None = None
    decided_note: str | None = None


class ServiceUpdate(BaseModel):
    employee_code: str | None = Field(default=None, max_length=50)
    amount: float | None = Field(default=None, ge=0, le=10_000_000)
    service_type: str | None = Field(default=None, max_length=100)
    note: str | None = Field(default=None, max_length=1000)


class ServiceReview(BaseModel):
    status: str = Field(pattern="^(approved|rejected)$")
    note: str | None = Field(default=None, max_length=1000)
    notify_sms: bool = True


class ServiceReviewBatch(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=500)
    status: str = Field(pattern="^(approved|rejected)$")
    note: str | None = Field(default=None, max_length=1000)
    notify_sms: bool = True


class PaymentCreate(BaseModel):
    amount: float = Field(gt=0, le=10_000_000)
    note: str | None = Field(default=None, max_length=500)
    month: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}$")
    notify_sms: bool = False


class SmsSettingsUpdate(BaseModel):
    enabled: bool | None = None
    provider: str | None = Field(default=None, pattern="^(generic_http|twilio|log|device_sms)$")
    api_url: str | None = Field(default=None, max_length=500)
    api_key: str | None = Field(default=None, max_length=500)
    sender: str | None = Field(default=None, max_length=50)
    approved_template: str | None = Field(default=None, max_length=600)
    payment_template: str | None = Field(default=None, max_length=600)


class EmployeeRequestOut(ORMModel):
    id: int
    service_id: int | None = None
    created_by: str
    employee_code: str
    name: str
    job_title: str | None = None
    department: str | None = None
    company: str | None = None
    note: str | None = None
    status: str
    created_at: datetime


class NotificationOut(ORMModel):
    id: int
    title: str
    body: str
    link: str | None = None
    read_at: datetime | None = None
    created_at: datetime


class DashboardOut(BaseModel):
    stats: dict[str, int | float]
    recent: list[ServiceOut] = []
    pending_count: int = 0


class OptionOut(BaseModel):
    service_types: list[str] = []
    departments: list[str] = []
    companies: list[str] = []
    job_titles: list[str] = []
