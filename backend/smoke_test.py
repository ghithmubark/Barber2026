"""اختبار دخان سريع للـ API (يعمل بعد تشغيل uvicorn على المنفذ 8011)."""

import json
import urllib.request
import urllib.error

BASE = "http://127.0.0.1:8011"
DEVICE = "smoke-test-device-001"


def call(path, method="GET", body=None, token=None):
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = {
        "Content-Type": "application/json",
        "X-Device-Id": DEVICE,
        "Origin": "capacitor://localhost",
    }
    if token:
        headers["Authorization"] = "Bearer " + token
    req = urllib.request.Request(BASE + path, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=15) as res:
            raw = res.read().decode("utf-8")
            return res.status, json.loads(raw) if raw else {}
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8")
        return exc.code, json.loads(raw) if raw else {}


def login(username, password):
    status, data = call("/api/auth/login", "POST", {"username": username, "password": password})
    assert status == 200, (status, data)
    return data


def main():
    print("health:", call("/health"))
    barber = login("barber1", "Barber@12345")
    btoken = barber.get("access_token")
    print("barber login:", barber.get("user", {}).get("role"), "token:", bool(btoken))
    print("dashboard:", call("/api/barber/dashboard", token=btoken)[0])
    created = call(
        "/api/barber/services", "POST",
        {"employee_code": "80045", "amount": 30, "service_type": "حلاقة", "note": "اختبار"},
        btoken,
    )
    print("create service:", created[0], created[1].get("service_number"))
    assert created[0] == 201

    print("manager login:", login("manager", "Manager@12345").get("user", {}).get("role"))

    admin = login("admin", "Admin@12345")
    atoken = admin.get("access_token")
    pending = call("/api/admin/pending", token=atoken)
    print("pending:", pending[0], len(pending[1]) if isinstance(pending[1], list) else pending[1])
    if isinstance(pending[1], list) and pending[1]:
        sid = pending[1][0]["id"]
        print("review:", call(f"/api/admin/services/{sid}/review", "POST", {"status": "approved"}, atoken))
    summary = call("/api/admin/reports/summary", token=atoken)
    print("summary:", summary[0], {k: summary[1][k] for k in ("total_count", "approved_count", "total_amount")})
    print("SMOKE OK")


if __name__ == "__main__":
    main()
