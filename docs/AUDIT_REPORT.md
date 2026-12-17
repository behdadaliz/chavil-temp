# گزارش ممیزی آمادگی تولید چویل

تاریخ ممیزی: ۱۴۰۵/۰۵/۰۵  
دامنه: کل مخزن Node.js/Express/Mongoose، قالب‌ها و JavaScript/CSS سفارشی، پنل کاربر و مدیر، مسیرهای مالی و سرویس‌های جانبی.

## خلاصه اجرایی

در این دور، مسیرهای حساس پرداخت، کیف پول، کوپن، SSE، job سبد رهاشده، ایندکس‌ها، خاموش‌شدن سرویس و تنظیمات تولید بررسی و اصلاح شدند. هیچ ایراد Critical اثبات‌شده‌ای پس از اصلاح باز نمانده است؛ با این حال اجرای MongoDB به‌صورت standalone و نبود دیتابیس تست محلی، تضمین اتمی چندسندی و آزمون یکپارچه واقعی را محدود می‌کند و یک blocker سطح High برای انتشار مالی بدون کنترل تکمیلی است.

هیچ اتصال تولیدی، پرداخت واقعی، ایمیل واقعی یا SMS واقعی انجام نشد. فایل `.env` خوانده، چاپ یا وارد خروجی نشد.

## معماری و دامنه بررسی‌شده

- ورودی برنامه و lifecycle: `server.js`
- پیکربندی: `src/config`, session، CORS، proxy، rate limit و health
- احراز هویت و دسترسی: `src/middlewares`, MFA، نقش admin و product_manager
- مدل‌ها و ایندکس‌ها: `src/models/index.js`
- API: ثبت‌نام، سبد، checkout، پرداخت، کیف پول، سفارش، مرجوعی، تیکت، اعلان، مدیریت، گزارش و محتوا
- سرویس‌ها: زرین‌پال، پیامک/ایمیل، realtime، بازیابی سبد، SEO، analytics و renderer
- frontend: shell، chunkهای client و CSS، RTL و responsive
- تست‌ها، اسکریپت‌ها، `.gitignore` و مستندات deployment

## خط مبنا

- `npm.cmd run check`: موفق
- `npm.cmd test`: ۶۶ تست موفق
- lint: اسکریپت lint در پروژه تعریف نشده است
- startup واقعی: اجرا نشد؛ MongoDB محلی/ایزوله در دسترس نبود و اتصال به دیتابیس تولید ممنوع بود

## یافته‌های تأییدشده و وضعیت اصلاح

| شدت | یافته و بازتولید | علت ریشه‌ای | اصلاح | فایل‌ها / آزمون |
|---|---|---|---|---|
| High | callback پرداخت می‌توانست قبل از تکمیل اثر محلی، Payment را موفق کند؛ خطای commit بعدی باعث ناسازگاری می‌شد | ترتیب نادرست نهایی‌سازی و نبود عملیات idempotent مستقل برای شارژ کیف پول | ابتدا اثر سفارش/کیف پول اعمال و فقط بعد Payment موفق می‌شود؛ شارژ کیف پول operation key یکتا و rollback جبرانی دارد | `src/routes/api.js`, `src/models/index.js`, `test/production-readiness.test.js` |
| High | پرداخت کامل با کیف پول در replay می‌توانست سفارش ناموفق را موفق تلقی یا رزرو را زودتر نهایی کند | شرط `gatewayAmount === 0` و ثبت ledger با وضعیت success پیش از تکمیل سفارش | ledger ابتدا pending، سپس پس از موفقیت سفارش finalize می‌شود؛ replay فقط وضعیت پایدار را reconcile می‌کند | `src/routes/api.js`, `test/production-readiness.test.js` |
| High | مصرف هم‌زمان کوپن می‌توانست از سقف کلی یا per-user عبور کند | read/modify/save غیراتمی | رزرو با `findOneAndUpdate` شرط‌دار و آزادسازی با update اتمی انجام می‌شود | `src/routes/api.js`, `test/production-readiness.test.js` |
| High | درخواست تکراری اصلاح کیف پول مدیر روی Mongo standalone می‌توانست دوبار اعمال شود | ثبت idempotency بعد از تغییر موجودی | ledger یکتای pending قبل از CAS موجودی رزرو می‌شود؛ شکست CAS ثبت و replay بدون debit/credit دوم پاسخ داده می‌شود | `src/routes/api.js`, `src/models/index.js`, `test/security.test.js` |
| High | بعضی رویدادهای تیکت/کاربر از SSE عمومی قابل انتشار بودند | تفکیک ناکافی audience و payload | رویداد عمومی فقط `content:update` با payload پاک‌سازی‌شده است؛ رویداد user/admin فقط به گیرنده مجاز می‌رسد | `src/services/realtime.js`, `src/routes/api.js`, `test/production-readiness.test.js` |
| High | authority و refId در پرداخت ضمانت یکتایی کافی نداشتند | ایندکس ساده/ناقص | ایندکس unique partial برای authority و `(gateway, refId)` افزوده شد | `src/models/index.js` |
| Medium | job سبد رهاشده در چند instance می‌توانست چندبار پیام بفرستد | lock فقط در حافظه process | lease مشترک Mongo با `JobLock` و آزادسازی قطعی افزوده شد | `src/services/cartRecovery.js`, `src/models/index.js` |
| Medium | SMS به provider گره خورده و تست امن قطعی نداشت | منطق provider و business در هم آمیخته | providerهای `smsir`, `mock`, `disabled` با timeout، validation و mock بدون شبکه جدا شدند | `src/services/smsProvider.js`, `src/services/broadcast.js`, `src/config/env.js` |
| Medium | سرویس shutdown کنترل‌شده و هشدار پیکربندی ناقص داشت | lifecycle پراکنده | SIGTERM/SIGINT، بستن HTTP/Mongo/Redis، timeout اجباری و هشدارهای safe تولید اضافه شد | `server.js`, `src/config/database.js`, `src/security/rateLimitStore.js`, `src/config/productionReadiness.js` |
| Medium | چند query پرتکرار ایندکس مرکب نداشت | ایندکس‌گذاری بیشتر حول uniqueها بود | ایندکس‌های product/order/wallet transaction/return/notification/ticket بر اساس query pattern افزوده شد | `src/models/index.js` |
| Low | middleware عمومی بعد از هر write رویداد content پخش می‌کرد | invalidation بیش‌ازحد کلی | middleware حذف و انتشار به نقاط domain-specific محدود شد | `src/routes/api.js`, `test/basic.test.js` |

## QA بصری

یک preview محلی بدون دیتابیس و بدون سرویس خارجی با shell و CSS واقعی پروژه ساخته و با داده‌های ساختگی شامل عنوان طولانی، تصویر مفقود، قیمت بزرگ و محصول ناموجود بررسی شد.

- viewportها: `360x800`, `390x844`, `768x1024`, `1366x768`, `1920x1080`
- صفحات: خانه، محصولات، محصول، سبد، پشتیبانی، ورود، ثبت‌نام، پنل کاربر و پنل مدیر
- ۴۵ ترکیب صفحه/viewport
- نتیجه: اسکرول افقی سند یا main مفقود مشاهده نشد؛ console error/warning مشاهده نشد
- بررسی تصویری مستقیم روی خانه موبایل، لیست موبایل، محصول تبلت، مدیر دسکتاپ و سبد نمایش عریض انجام شد

این QA اجرای واقعی hydration و داده‌های authenticated را پوشش نمی‌دهد؛ محدودیت در `KNOWN_LIMITATIONS.md` ثبت شده است.

## تست‌های افزوده/به‌روزشده

- حریم خصوصی SSE
- mock پیامک بدون شبکه
- هشدارهای production
- ترتیب نهایی‌سازی پرداخت/کیف پول
- رزرو اتمی کوپن و lease job
- قراردادهای امنیتی callback و realtime
- syntax check برای مدل، database، realtime و preview بصری

## نتیجه نهایی قابل اجرا

- `npm.cmd run check`: موفق
- `npm.cmd test`: ۷۲ موفق، ۰ ناموفق، ۰ skipped
- `node --test --test-isolation=none test/security.test.js`: ۱۶ موفق
- QA مرورگر محلی: ۴۵ ترکیب، ۰ overflow افقی سند، ۰ خطای console
- lint: اجرا نشد؛ اسکریپت lint تعریف نشده است
- startup متصل به DB: اجرا نشد؛ دیتابیس تست ایزوله در دسترس نبود

## ریسک باقیمانده

- اجرای مالی production روی standalone MongoDB فاقد تراکنش چندسندی واقعی است.
- callback زرین‌پال، SMTP و SMS.ir با سرویس واقعی تست نشدند.
- restore بکاپ در این محیط انجام نشد.
- مسیرهای authenticated و دیتابیس‌محور end-to-end اجرا نشدند.
- جزئیات کامل در `docs/KNOWN_LIMITATIONS.md` آمده است.
