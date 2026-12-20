# تطبيق السائق — فيول آب (Flutter)

واجهة عربية من اليمين لليسار تتصل بـ FuelUp API فقط (لا أسرار داخل التطبيق؛ عنوان الخادم وقت البناء).

```bash
flutter build apk --release --dart-define=API_URL=https://api.example.com          # الإنتاج (https فقط)
flutter build apk --release --dart-define=API_URL=… --dart-define=ALLOW_SERVER_CHANGE=true   # نسخة اختبار: عنوان الخادم في شاشة الدخول
flutter build web --dart-define=API_URL=                                             # المتصفح على خادم FuelUp نفسه
```

## الشاشات

- **الدخول** (`lib/screens/login.dart`): كلمة المرور ثم التحقق بخطوتين عند الحاجة.
- **الرئيسية** (`lib/screens/home.dart`): تقرير التعبئة، الطلب الجاري، طلباتي، السابقة، مركباتي، الإشعارات.
- **الرحلة** (`lib/screens/trip.dart`): خطوات التحميل ← الانطلاق ← الوصول ← فحص الأختام ← التسليم، ونقل الرحلة بين السائقين.
- **تقرير التعبئة** (`lib/fill/`): الصور والمراحل مع الحفظ دون اتصال (`fill/outbox.dart`).
- **إجراءات التشغيل (1.9)** في شاشة الرحلة (`lib/ops/`)، لسائق الرحلة فقط وحين يقبلها الخادم:
  - `waiting_screen.dart`: «وصلت لموقع التحميل»، «غادرت موقع العميل»، وأوقات كل بوابة بمصدرها والانتظار الجاري مقابل المجاني في العقد.
  - `recipient_screen.dart`: تأكيد المستلم بالتوقيع على الشاشة (PNG) أو بالرمز لمرة واحدة، مع المحاولات المتبقية.
  - `direct_fuel_screen.dart`: تزويد مباشر لمعدة بمسح QR (`FUELUP:EQ:<الرمز>`، حزمة `mobile_scanner`) أو كتابة الرمز، مع العداد والمشغّل وصورة.
  - `stage_screen.dart`: التسليم بين مراحل الشحنة (الكمية والأختام والصورة) واستلامه بالكمية المستلمة أو الاعتراض.
  - `ops_outbox.dart`: كل كتابة تُحفظ على الجهاز وتُرسل بالترتيب عند عودة الشبكة (عدا الرمز لمرة واحدة: يُتحقق منه مباشرة).

التفاصيل والمسارات: «تطبيق السائق (Flutter)» في `docs/LOGISTICS.md`.

## الاختبارات

```bash
flutter analyze
flutter test                                   # اختبارات الواجهة بخادم مُحاكى (test/*.dart)؛ اختبارات test/live تُتخطى دون خادم
# ضد خادم محلي (انظر tests/README.md):
cd ../tests && node driver-ops-flow.mjs prepare        # يطبع قيم --dart-define
cd ../mobile && flutter test test/live/driver_ops_test.dart --dart-define=API_URL=http://127.0.0.1:5004 <DEFINES>
cd ../tests && node driver-ops-flow.mjs verify
```

يحتاج جهازًا حقيقيًا للتحقق: الكاميرا (QR والصور) وإذنها، والتوقيع بالإصبع، وحفظ الملفات بعد إغلاق التطبيق.
