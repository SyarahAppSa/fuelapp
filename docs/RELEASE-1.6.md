# إصدار 1.6.0 — دليل النشر على الإنتاج

**من:** 1.4.0 (`f71440d`) **إلى:** `feature/ux-v3`، ودمجه في `main` سريع (fast-forward).

## المحتوى
- **لوحة التحكم الجديدة:** شاشة واحدة، 6 مؤشرات و6 بطاقات، تصفية حسب موقع التحميل والفترة، و«وضع العرض».
- **إعادة تصميم كل الصفحات الداخلية:** التشغيل، التوثيق، الإدارة، والأسطول.
- **مكوّنات مشتركة جديدة في `web/src/ds`:** `list`، `detail`، `ops`، `form`.
- **الخادم:**
  - `GET /api/dashboard/summary` يقبل `stationId` اختياريًا.
  - حقول جديدة: `series`، `driverStatus`، `flagged`، `netOutOfTolerance`.
  - الصلاحية نفسها (Ops: View)، ولا هجرة.
- **البناء:** `.github/workflows/image.yml` يبني صورة `Dockerfile.render` على GitHub ويرفعها إلى `ghcr.io/syarahappsa/fuelapp:<sha>`.

## قاعدة البيانات
- **لا هجرة** في هذا الإصدار.
- **نسخة احتياطية قبل النشر:** تصدير Render `dpg-dbuccdkipgvc738ggkkg-a/2026-12-17T19:32Z`، وتم التحقق منها بـ `pg_restore -l` (57 جدول بيانات).

## طريقة النشر (صورة جاهزة بدل بناء Render)
دقائق البناء في Render منتهية، لذلك تُحوَّل خدمة الإنتاج لتأخذ صورة جاهزة كما حدث لخدمة التجربة:
1. دمج طلب الدمج في `main` (`autoDeploy=no`).
2. انتظار نجاح workflow «image» على commit الدمج.
3. `PATCH /services/srv-dbucd4uc6qcc73dauhng` بالقيم:
   - `image.imagePath = ghcr.io/syarahappsa/fuelapp:<sha>`
   - `registryCredentialId = rgc-dci30261egvs73f9o3b0` (ghcr-fuelapp)
   - القرص `/data` يبقى كما هو.
4. `App__Version=1.6.0`.
5. `POST /deploys {"imageUrl": …}` ومتابعة النشر حتى يصبح `live`.
6. **الفحص بعد النشر:**
   - `/health` يعمل.
   - صفحة الدخول بلا أخطاء.
   - `/driver/` يفتح.
   - لوحة عملي، ثم `/dashboard`، ثم توثيق التعبئة.

## التراجع
- **نشر صورة 1.4.0:** `ghcr.io/syarahappsa/fuelapp:3eef0020555ef7b02fee8394a71cd6ee904f6106`.
  - مصدرها الفرع `release/1.4.0-image`: نفس كود `f71440d` مع ملف البناء فقط.
  - تنشر بـ `POST /deploys {"imageUrl": …}`.
- **قاعدة البيانات:** لا تحتاج استعادة، لأنه لا توجد هجرة.
