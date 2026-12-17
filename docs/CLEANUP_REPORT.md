# گزارش پاک‌سازی و سازمان‌دهی

## تغییرات انجام‌شده

- صفحه بلااستفاده `public/about.html` حذف و ارجاع آن از sitemap برداشته شد.
- handler قدیمی و تکراری callback پرداخت حذف و فقط مسیر صریح `410` برای نسخه legacy نگه داشته شد.
- broadcast عمومی و پرنویز پس از هر write حذف شد و realtime به رویدادهای domain-specific محدود شد.
- منطق provider پیامک از business logic جدا و در `src/services/smsProvider.js` متمرکز شد.
- warningهای startup در `src/config/productionReadiness.js` متمرکز شدند.
- lock job زمان‌بندی‌شده به مدل مشترک `JobLock` منتقل شد.
- check script برای فایل‌های حساس تازه/تغییریافته گسترش یافت.
- ابزار محلی `scripts/visual-audit-preview.js` اضافه شد تا UI با fixture ساختگی و بدون DB یا provider خارجی قابل بررسی باشد.
- `.gitignore` برای backup، coverage، test result، report و فایل موقت کامل شد.
- تست‌های source-contract قدیمی با معماری امن‌تر callback/realtime همگام شدند.

## فایل‌ها و وابستگی‌ها

- dependency جدید یا framework جدید اضافه نشد.
- dependency حذف نشد؛ حذف بدون اثبات استفاده انجام نشد.
- فایل upload، دیتای runtime یا اطلاعات کاربر حذف نشد.
- فایل `.env` دست‌کاری یا وارد خروجی نشد.

## CSS و frontend

- هویت بصری و مسیرهای موجود حفظ شد.
- chunkهای فعلی CSS نگه داشته شدند چون asset pipeline به نام آن‌ها وابسته است.
- پاک‌سازی بزرگ CSS یا ادغام chunkها انجام نشد؛ ریسک regression در UI از منفعت آن بیشتر بود.
- preview بصری به‌جای افزودن CSS آزمایشی به production، از chunkهای واقعی استفاده می‌کند.

## بهبود ساختاری

- عملیات مالی جدید به helperهای مشخص برای reserve/finalize/release تقسیم شد.
- SMS provider، startup readiness و realtime sanitization مرزهای روشن‌تری دارند.
- ایندکس‌های query-oriented کنار schema مربوط قرار گرفتند.

## موارد عمداً باقی‌مانده

- `src/routes/api.js` بسیار بزرگ است؛ شکستن کامل آن در این دور انجام نشد چون refactor وسیع برای مسیرهای مالی پرریسک بود.
- bridge سازگاری `src/middleware/auth.js` حذف نشد چون حذف مسیر string-based بدون تست کامل deployment قابل اثبات نبود.
- chunkهای legacy فقط در صورتی حذف می‌شوند که manifest و تمام referenceهای runtime در یک migration مستقل بررسی شوند.

تمام تغییرات cleanup با هدف حفظ رفتار موجود انجام شده‌اند؛ حذف feature یا تغییر URL صورت نگرفت.

