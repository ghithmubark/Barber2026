"""استيراد بيانات الموظفين من CSV أو Excel (نفس آلية تطبيق الرحلات)."""

import csv
import io
import re
from datetime import date, datetime, time

from openpyxl import load_workbook
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.models import Employee

MAX_IMPORT_ROWS = 50000
MAX_FIELD_LEN = 200

_ALIASES = {
    "employee_code": "employee_code",
    "employeecode": "employee_code",
    "code": "employee_code",
    "كود الموظف": "employee_code",
    "كود": "employee_code",
    "الرقم الوظيفي": "employee_code",
    "name": "name",
    "employee_name": "name",
    "الاسم": "name",
    "اسم الموظف": "name",
    "job_title": "job_title",
    "jobtitle": "job_title",
    "الوظيفة": "job_title",
    "المسمى": "job_title",
    "المسمى الوظيفي": "job_title",
    "department_name": "department_name",
    "department": "department_name",
    "الإدارة": "department_name",
    "القسم": "department_name",
    "company_name": "company_name",
    "company": "company_name",
    "الشركة": "company_name",
    "phone": "phone",
    "mobile": "phone",
    "رقم الهاتف": "phone",
    "الهاتف": "phone",
    "gender": "gender",
    "النوع": "gender",
    "الجنس": "gender",
}


def normalize_phone(value: str | None) -> str | None:
    """تنظيف رقم الهاتف من محارف الاتجاه والمسافات: يبقي الأرقام و+ فقط."""
    if value is None:
        return None
    text = str(value).strip()
    if not text:
        return None
    cleaned = re.sub(r"[^\d+]", "", text)
    if cleaned.startswith("00"):
        cleaned = "+" + cleaned[2:]
    return cleaned or None


def _norm_header(value: str) -> str:
    text = str(value or "").strip()
    text = text.replace("أ", "ا").replace("إ", "ا").replace("آ", "ا")
    text = text.replace("ة", "ه").replace("ى", "ي")
    text = re.sub(r"[\s_\-\.\/\\]+", "", text)
    return text.lower()


def _map_columns(headers: list) -> dict[str, int]:
    mapping: dict[str, int] = {}
    for index, value in enumerate(headers):
        key = _ALIASES.get(_norm_header(value))
        if key and key not in mapping:
            mapping[key] = index
    return mapping


def _clean(value) -> str:
    if value is None:
        return ""
    if isinstance(value, datetime):
        return value.strftime("%Y-%m-%d %H:%M:%S")
    if isinstance(value, date):
        return value.strftime("%Y-%m-%d")
    if isinstance(value, time):
        return value.strftime("%H:%M:%S")
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    text = str(value).strip()
    if text and text[0] in ("=", "+", "-", "@", "\t", "\r"):
        text = "'" + text  # منع حقن الصيغ في Excel
    return text[:MAX_FIELD_LEN]


def parse_employee_rows(data: bytes, filename: str) -> list[dict[str, str]]:
    """إرجاع صفوف موحّدة من ملف CSV أو XLSX."""
    name = (filename or "").lower()
    rows: list[tuple[list, dict[str, int]]] = []

    if name.endswith(".xlsx") or name.endswith(".xlsm"):
        workbook = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
        sheet = workbook.active
        iterator = sheet.iter_rows(values_only=True)
        headers = next(iterator, None)
        if headers is None:
            return []
        mapping = _map_columns(list(headers))
        for raw in iterator:
            if len(rows) >= MAX_IMPORT_ROWS:
                break
            rows.append((list(raw), mapping))
        workbook.close()
    else:
        text = data.decode("utf-8-sig", errors="replace")
        reader = csv.reader(io.StringIO(text))
        headers = next(reader, None)
        if headers is None:
            return []
        mapping = _map_columns(list(headers))
        for raw in reader:
            if len(rows) >= MAX_IMPORT_ROWS:
                break
            rows.append((list(raw), mapping))

    result: list[dict[str, str]] = []
    for raw, mapping in rows:
        item = {
            key: _clean(raw[index]) if index < len(raw) else ""
            for key, index in mapping.items()
        }
        if item.get("employee_code") or item.get("name"):
            result.append(item)
    return result


def import_employee_rows(db: Session, rows: list[dict[str, str]]) -> dict:
    """إدراج/تحديث الموظفين حسب كود الموظف، مع تقرير بالصفوف المرفوضة."""
    created = 0
    updated = 0
    skipped: list[dict] = []

    for number, row in enumerate(rows, start=2):
        code = (row.get("employee_code") or "").strip()
        name = (row.get("name") or "").strip()
        if not code or not name:
            skipped.append({"row": number, "error": "الكود أو الاسم مفقود"})
            continue
        employee = db.scalar(select(Employee).where(Employee.employee_code == code))
        if employee is None:
            employee = Employee(employee_code=code, name=name)
            db.add(employee)
            created += 1
        else:
            employee.name = name
            updated += 1
        employee.job_title = row.get("job_title") or None
        employee.department_name = row.get("department_name") or None
        employee.company_name = row.get("company_name") or None
        employee.phone = normalize_phone(row.get("phone"))
        employee.gender = row.get("gender") or None
        employee.is_active = True

    db.commit()
    return {"received": len(rows), "created": created, "updated": updated, "skipped": skipped}
