# نظام صالون الحلاقة — V1.0.0

نظام ويب وجوال لإدارة عمليات الحلاقة، مبني **بنفس آلية تطبيق رحلات السائقين**:
Backend منفصل عن Frontend، واجهة عربية RTL، أدوار، جلسات محمية، اعتماد من المدير،
وتقارير قابلة للتصفية والتصدير إلى Excel وPDF. **لم يتم تعديل تطبيق السائقين.**

## البنية

- **Backend:** Python 3.13 + FastAPI + SQLAlchemy + JWT + TOTP + كلمات مرور scrypt
- **Frontend:** Next.js 16 + TypeScript + React + Capacitor (جوال) + RTL
- **قاعدة البيانات:** SQLite محلياً، وPostgreSQL (Supabase Session pooler) عند النشر
- **النشر:** Render (خدمتان natives، بدون Docker)

```text
صالون الحلاقة/
├── backend/     # FastAPI + نماذج + واجهات + تقارير + بيانات أولية
├── frontend/    # Next.js (static export) + Capacitor
├── docs/        # استيراد الموظفين والنشر
├── scripts/     # تشغيل محلي على Windows
├── render.yaml
└── VERSION.txt
```

## التشغيل المحلي

المنافذ: **الواجهة 2288**، **الخادم 8011**.

### Backend

```powershell
cd backend
py -3.13 -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
copy .env.example .env
uvicorn app.main:app --reload --port 8011
```

### Frontend (نافذة PowerShell أخرى)

```powershell
cd frontend
npm install
copy .env.example .env
npm run dev
```

ثم افتح `http://localhost:2288`.
أو شغّل النسخة المبنية: `npm run build && npm run serve` على المنفذ 2288.

## الأدوار

| الدور | الصلاحية |
|---|---|
| **حلاق (barber)** | يدخل كود الموظف والمبلغ ونوع الخدمة، ويرسل العملية للاعتماد، ويتابع عملياته |
| **مدير الصالون (supervisor)** | يعتمد/يرفض العمليات وطلبات الموظفين الجدد، ويدير الحلاقين والموظفين، ويعرض التقارير |
| **مدير النظام (admin)** | كل الصلاحيات بما فيها المستخدمون وإعادة ضبط 2FA |
| **مستعرض (viewer)** | التقارير فقط |

## آلية العمل (مطابقة لآلية الرحلات)

1. يُسجّل الحلاق دخوله، ثم من «عملية جديدة» يُدخل **كود الموظف** و**المبلغ** ونوع الخدمة.
2. إذا كان الكود موجوداً في كشف الموظفين تُربط العملية بالموظف؛ وإلا يُنشأ **طلب موظف جديد** ليُعتمد أيضاً.
3. تُحفظ العملية بحالة `pending` ويُنشأ إشعار لمدير الصالون.
4. المدير من «الاعتماد» يوافق أو يرفض؛ تُحدَّث الحالة ويُرسل إشعار للحلاق.
5. العملية المعتمدة تظهر في **التقارير** بنفس آلية تقارير الرحلات:

- نظرة سريعة: إجمالي العمليات، المبالغ المعتمدة، بانتظار الاعتماد، الموظفون، رسم يومي، وأداء الحلاقين.
- تفاصيل العمليات: فلاتر (فترة، حلاق، حالة، نوع خدمة، كود موظف) + جدول + Excel/PDF.
- حسب الحلاق، المبالغ اليومية، بانتظار الاعتماد وطلبات الموظفين الجدد.
- التصدير: SpreadsheetML (Excel) وHTML/طباعة (PDF) — تماماً كما في تطبيق السائقين.

كل عملية لها رقم فريد: `SRV-{كود الحلاق}-{YYYYMMDD}-{NNN}`.

## بيانات الموظفين

الاستيراد من CSV/Excel من صفحة «إدارة النظام → الموظفون» أو:

```http
POST /api/admin/employees/import
```

الأعمدة ومرادفاتها العربية في `docs/EMPLOYEE-IMPORT.md`.

## الحسابات التجريبية (التطوير فقط)

| الدور | المستخدم | كلمة المرور |
|---|---|---|
| حلاق | barber1 / barber2 | Barber@12345 |
| مدير الصالون | manager | Manager@12345 |
| مدير النظام | admin | Admin@12345 |
| مستعرض | viewer | Viewer@12345 |

في الإنتاج: لا توجد كلمات تجريبية؛ حساب `admin` يُنشأ من `BOOTSTRAP_ADMIN_PASSWORD`
ويُجبر على تغيير كلمة المرور، والتحقق بخطوتين إلزامي للمديرين.

## النشر على Render

### خدمة Docker واحدة (مثل خدمة `Barber2026`)

الـ `Dockerfile` في الجذر يبني الواجهة ويشغّل API والواجهة معاً على `$PORT`
(الخادم يقدّم `frontend/dist` للتوجيه الداخلي). أضف متغيرات البيئة في Render:

- `DATABASE_URL` = Supabase Session pooler (أو اتركه فارغاً لقاعدة SQLite داخل الحاوية).
- `SECRET_KEY` = قيمة عشوائية 32+ حرفاً (**إلزامي في الإنتاج**).
- `BOOTSTRAP_ADMIN_PASSWORD` = 12 حرفاً على الأقل (لأول تشغيل فقط، ثم يحذف).
- `PORT` يضبطه Render تلقائياً.

بعد أول commit على `main` سيبدأ النشر تلقائياً.

### Blueprint بخدمتين

`render.yaml` ينشئ `salon-api` و`salon-web` كخدمتين منفصلتين (Python + Node) بدون Docker.
أدخل `DATABASE_URL` و`BOOTSTRAP_ADMIN_PASSWORD` و`SECRET_KEY` كأسرار،
واضبط `NEXT_PUBLIC_API_URL` على رابط الـ API.

> لا ترفع ملفات `.env` ولا كلمات المرور إلى Git. في الإنتاج التحقق بخطوتين إلزامي للمديرين.

## ملاحظات

- التحقق بخطوتين (TOTP) مفعّل إجبارياً في الإنتاج لحسابات المديرين، واختياري في التطوير.
- رموز الجلسة مرتبطة بالجهاز (`X-Device-Id`)، مع تجديد مُدوَّر وكشف إعادة الاستخدام.
## تطبيق الجوال (Capacitor)

- مشروع Android موجود في `frontend/android`، وAPK موقّع جاهز في `handover/salon-barber-v1.0.0-release.apk`
  (توقيع `CN=Salon Barber System` — لا ترفع `keystore.properties` أو `*.jks` إلى Git).
- لإعادة البناء: `npm run build` ثم `npx cap sync android` ثم `gradle assembleRelease` من `frontend/android`.
- **العمل دون إنترنت:** خزنة محلية مشفّرة (AES-GCM + PIN + PBKDF2 600k) تحفظ كشف الموظفين والعمليات.
  يمكن إضافة/تعديل/حذف العمليات دون اتصال، وتُوضع في طابور عمليات (`/api/sync/operations`) تُزامن تلقائياً عند عودة الاتصال.
- عند أول دخول بعد تسجيل الدخول يُطلب رمز PIN مكوّن من 6 أرقام لفتح الخزنة.
- إرسال العمليات واعتمادها يتم مباشرة إلى الخادم عند الاتصال، مع بقاء النسخة المحلية للعرض دون إنترنت.
- لتغيير عنوان الخادم من الجوال: «حسابي → عنوان الخادم».

### التحديثات عن بُعد (OTA) والجسر الأصلي

- **OTA موقّع:** `npm run bundle` يبني حزمة ويب مشفّرة (AES-128-CBC) وموقّعة (RSA-SHA256) في
  `backend/updates/`، ويقدّمها الخادم عبر `/api/app/updates` و`/api/app/bundle/{file}`.
  المفتاح العام `frontend/ota-public.pem` يُلتزم في Git، والخاص `frontend/ota/ota-private.pem`
  محفوظ لديك فقط (لا ترفعه). التطبيق يتحقق من التوقيع ويرفض أي حزمة غير موقّعة.
- لنشر تحديث جديد: ارفع `VERSION.txt` → `npm run build` → `npm run bundle` → التزم
  `backend/updates/latest.json` والحزمة المشار إليها → الدفع إلى GitHub.
- **الجسر الأصلي `SalonNative`:** طباعة PDF عبر طابعة النظام، مشاركة نص، فتح/مشاركة ملفات Excel المُصدَّرة، وتنبيه قصير
  (`frontend/lib/nativeBridge.ts` + `SalonNativePlugin.java`).
