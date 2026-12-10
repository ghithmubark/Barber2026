"""إرسال الرسائل النصية للموظفين بعد اعتماد العمليات أو عند السداد.

البوابة قابلة للضبط من لوحة الإدارة (AppSetting) دون إعادة نشر:
- ``generic_http``: POST JSON ‏{to, message, sender} إلى api_url مع
  ``Authorization: Bearer api_key`` (مناسب لبوابات SMS المحلية).
- ``twilio``: واجهة Twilio (AccountSID/AuthToken في api_url/api_key).
- ``log``: وضع تطوير يكتب الرسالة في السجل فقط بدون إرسال.

كل رسالة تُحفظ في ``sms_messages`` أولاً (طابور) ثم يُحدَّث حالها بعد
الإرسال، حتى لا تضيع الرسائل عند انقطاع الشبكة ويمكن إعادة إرسالها.
"""

import logging
from datetime import datetime, timezone

import httpx
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models.models import (
    AppSetting,
    Employee,
    EmployeePayment,
    ServiceRecord,
    ServiceStatus,
    SmsMessage,
    utcnow,
)

logger = logging.getLogger("app.sms")

DEFAULT_APPROVED_TEMPLATE = (
    "عزيزنا {name}، تم اعتماد خدمة الحلاقة بمبلغ {amount} ريال. "
    "إجمالي الشهر حتى الآن: {total} ريال. صالون الحلاقة — شكراً لكم."
)
DEFAULT_PAYMENT_TEMPLATE = (
    "عزيزنا {name}، تم تسجيل سداد بمبلغ {amount} ريال. "
    "المتبقي على حسابك: {balance} ريال. صالون الحلاقة — شكراً لكم."
)

_DEFAULTS = {
    "enabled": "false",
    "provider": "generic_http",
    "api_url": "",
    "api_key": "",
    "sender": "SALON",
    "approved_template": DEFAULT_APPROVED_TEMPLATE,
    "payment_template": DEFAULT_PAYMENT_TEMPLATE,
}


def get_config(db: Session) -> dict[str, str]:
    rows = db.scalars(
        select(AppSetting).where(AppSetting.key.like("sms_%"))
    ).all()
    config = dict(_DEFAULTS)
    for row in rows:
        config[row.key[len("sms_"):]] = row.value or ""
    return config


def save_config(db: Session, values: dict[str, str | None]) -> dict[str, str]:
    for key, value in values.items():
        if value is None or key not in _DEFAULTS:
            continue
        row = db.get(AppSetting, f"sms_{key}")
        if row is None:
            row = AppSetting(key=f"sms_{key}")
            db.add(row)
        row.value = str(value)
    db.commit()
    return get_config(db)


def public_config(config: dict[str, str]) -> dict:
    return {
        "enabled": config.get("enabled") == "true",
        "provider": config.get("provider") or "generic_http",
        "api_url": config.get("api_url") or "",
        "api_key_set": bool(config.get("api_key")),
        "sender": config.get("sender") or "",
        "approved_template": config.get("approved_template") or DEFAULT_APPROVED_TEMPLATE,
        "payment_template": config.get("payment_template") or DEFAULT_PAYMENT_TEMPLATE,
    }


def month_key(moment: datetime | None = None) -> str:
    moment = moment or utcnow()
    return moment.astimezone(timezone.utc).strftime("%Y-%m")


def monthly_total(db: Session, employee_code: str, month: str | None = None) -> float:
    month = month or month_key()
    start = datetime.strptime(month + "-01", "%Y-%m-%d").replace(tzinfo=timezone.utc)
    end = (start.replace(day=28)).replace(day=28)
    # آخر يوم في الشهر
    if start.month == 12:
        end = start.replace(year=start.year + 1, month=1, day=1)
    else:
        end = start.replace(month=start.month + 1, day=1)
    total = db.scalar(
        select(func.coalesce(func.sum(ServiceRecord.amount), 0)).where(
            ServiceRecord.employee_code == employee_code,
            ServiceRecord.status == ServiceStatus.approved,
            ServiceRecord.submitted_at >= start,
            ServiceRecord.submitted_at < end,
        )
    )
    return round(float(total or 0), 2)


def account_summary(db: Session, employee: Employee, month: str | None = None) -> dict:
    month = month or month_key()
    start = datetime.strptime(month + "-01", "%Y-%m-%d").replace(tzinfo=timezone.utc)
    end = (
        start.replace(year=start.year + 1, month=1, day=1)
        if start.month == 12
        else start.replace(month=start.month + 1, day=1)
    )
    charged = db.scalar(
        select(func.coalesce(func.sum(ServiceRecord.amount), 0)).where(
            ServiceRecord.employee_code == employee.employee_code,
            ServiceRecord.status == ServiceStatus.approved,
            ServiceRecord.submitted_at >= start,
            ServiceRecord.submitted_at < end,
        )
    ) or 0
    paid = db.scalar(
        select(func.coalesce(func.sum(EmployeePayment.amount), 0)).where(
            EmployeePayment.employee_id == employee.id, EmployeePayment.month == month
        )
    ) or 0
    return {
        "month": month,
        "charged": round(float(charged), 2),
        "paid": round(float(paid), 2),
        "balance": round(float(charged) - float(paid), 2),
    }


def render(template: str, values: dict[str, str | float]) -> str:
    text = template or ""
    for key, value in values.items():
        text = text.replace("{" + key + "}", str(value))
    return text


def queue_message(
    db: Session,
    employee: Employee | None,
    body: str,
    *,
    employee_code: str,
    employee_name: str | None = None,
    service_id: int | None = None,
    payment_id: int | None = None,
    phone: str | None = None,
) -> SmsMessage:
    from app.services.employees import normalize_phone

    number = normalize_phone(
        phone if phone is not None else (employee.phone if employee else "")
    ) or ""
    message = SmsMessage(
        employee_id=employee.id if employee else None,
        employee_code=employee_code,
        employee_name=employee_name or (employee.name if employee else None),
        phone=number.strip() or None,
        body=body[:600],
        status="pending" if number.strip() else "no_phone",
        service_id=service_id,
        payment_id=payment_id,
    )
    db.add(message)
    return message


def _send(config: dict[str, str], phone: str, body: str) -> str:
    provider = config.get("provider") or "generic_http"
    if provider == "log" or config.get("enabled") != "true":
        logger.info("SMS (وضع التسجيل) إلى %s: %s", phone, body)
        return "log"
    url = (config.get("api_url") or "").strip()
    if not url:
        raise RuntimeError("عنوان بوابة SMS غير مضبوط")

    if provider == "twilio":
        account = url  # AccountSID أو الرابط الكامل
        endpoint = account if account.startswith("http") else f"https://api.twilio.com/2010-04-01/Accounts/{account}/Messages.json"
        response = httpx.post(
            endpoint,
            data={"To": phone, "From": config.get("sender") or "", "Body": body},
            auth=(account if not account.startswith("http") else account.split("/")[-3], config.get("api_key") or ""),
            timeout=15,
        )
    else:
        headers = {"Content-Type": "application/json"}
        if config.get("api_key"):
            headers["Authorization"] = f"Bearer {config['api_key']}"
        response = httpx.post(
            url,
            json={"to": phone, "message": body, "sender": config.get("sender") or ""},
            headers=headers,
            timeout=15,
        )
    if response.status_code >= 300:
        raise RuntimeError(f"بوابة SMS رفضت الرسالة ({response.status_code}): {response.text[:200]}")
    return provider


def process_outbox(db: Session, limit: int = 100) -> dict:
    """إرسال الرسائل المعلّقة؛ يفشل بهدوء ويبقي الرسالة قابلة لإعادة المحاولة.

    في وضع ``device_sms`` يبقى الإرسال للجهاز: التطبيق يقرأ الرسائل المعلّقة
    ويرسلها من شريحة الهاتف ثم يعلّمها «أُرسلت».
    """
    config = get_config(db)
    rows = db.scalars(
        select(SmsMessage)
        .where(SmsMessage.status == "pending")
        .order_by(SmsMessage.id)
        .limit(limit)
    ).all()
    if (config.get("provider") or "") == "device_sms":
        return {"sent": 0, "failed": 0, "checked": 0, "device": len(rows)}
    sent = failed = 0
    for row in rows:
        if not row.phone:
            row.status = "no_phone"
            continue
        row.attempts = (row.attempts or 0) + 1
        try:
            row.provider = _send(config, row.phone, row.body)
            row.status = "sent"
            row.sent_at = utcnow()
            row.error = None
            sent += 1
        except Exception as exc:
            row.error = str(exc)[:300]
            row.status = "failed"
            failed += 1
    db.commit()
    return {"sent": sent, "failed": failed, "checked": len(rows), "device": 0}


def queue_for_service(db: Session, record: ServiceRecord, template: str | None = None) -> SmsMessage | None:
    config = get_config(db)
    employee = db.get(Employee, record.employee_id) if record.employee_id else None
    if employee is None:
        employee = db.scalar(select(Employee).where(Employee.employee_code == record.employee_code))
    body = render(
        template or config.get("approved_template") or DEFAULT_APPROVED_TEMPLATE,
        {
            "name": (employee.name if employee else record.employee_name_snapshot) or record.employee_code,
            "amount": f"{float(record.amount or 0):.2f}",
            "total": f"{monthly_total(db, record.employee_code):.2f}",
            "code": record.employee_code,
        },
    )
    return queue_message(
        db, employee, body,
        employee_code=record.employee_code,
        employee_name=record.employee_name_snapshot,
        service_id=record.id,
    )


def queue_for_payment(db: Session, payment: EmployeePayment, employee: Employee) -> SmsMessage:
    config = get_config(db)
    summary = account_summary(db, employee, payment.month)
    body = render(
        config.get("payment_template") or DEFAULT_PAYMENT_TEMPLATE,
        {
            "name": employee.name,
            "amount": f"{float(payment.amount or 0):.2f}",
            "balance": f"{summary['balance']:.2f}",
            "total": f"{summary['charged']:.2f}",
            "code": employee.employee_code,
        },
    )
    return queue_message(
        db, employee, body,
        employee_code=employee.employee_code,
        employee_name=employee.name,
        payment_id=payment.id,
    )
