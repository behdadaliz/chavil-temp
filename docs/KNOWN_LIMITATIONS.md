# محدودیت‌ها و blockerهای شناخته‌شده

## High

### نبود تراکنش چندسندی روی MongoDB standalone

کد برای standalone دارای CAS، operation key و compensation است، اما در خرابی process بین چند write نمی‌تواند همان تضمین replica-set transaction را بدهد. برای انتشار مطمئن مسیرهای پرداخت، کیف پول، رزرو موجودی، لغو و بازگشت وجه، replica set و `MONGO_TRANSACTIONS_ENABLED=true` لازم است.

### نبود آزمون یکپارچه با دیتابیس ایزوله

در محیط ممیزی MongoDB محلی در دسترس نبود. بنابراین ثبت‌نام/login واقعی، ownership، checkout، callback، رقابت موجودی و wallet با database واقعی اجرا نشدند. تست‌های فعلی عمدتاً unit و source-contract هستند. پیش از production یک test DB موقت و suite یکپارچه تکرارپذیر لازم است.

### restore بکاپ اجرا نشده

فرایند مستند شده، اما ابزار MongoDB و دیتابیس restore ایزوله در این محیط موجود نبود. تا اجرای restore واقعی و کنترل داده‌ها، backup readiness کامل تلقی نمی‌شود.

## Medium

### providerهای واقعی تست نشدند

زرین‌پال، SMTP و SMS.ir عمداً فراخوانی نشدند. قراردادها و mockها بررسی شده‌اند، اما پذیرش واقعی provider، timeout edge و محدودیت حساب باید در sandbox/staging کنترل شود.

### جریان مرجوعی و refund کامل نیست

- time window مشخص و enforce‌شده برای return وجود ندارد.
- refund واقعی gateway پیاده‌سازی/تأیید نشده است.
- partial return چند variant و درخواست‌های هم‌زمان نیاز به state machine و تست DB دقیق‌تر دارند.
- وضعیت `refunded` نباید معادل refund واقعی زرین‌پال تلقی شود مگر provider transaction ثبت شود.

### autoIndex در production خاموش است

ایندکس‌های schema به‌صورت خودکار در production ساخته نمی‌شوند. deployment باید migration/verification صریح داشته باشد؛ در غیر این صورت unique guaranteeهای جدید در DB اعمال نمی‌شوند.

### حذف کامل کاربر و تاریخچه مالی

مسیر حذف کامل کاربر مطابق رفتار فعلی می‌تواند تاریخچه مرتبط را حذف کند. برای الزامات حسابداری/ممیزی بهتر است anonymization و retention policy جایگزین hard delete شود. تغییر آن نیازمند تصمیم کسب‌وکار و migration است.

### رشد آرایه‌ها و pagination

آرایه‌های `readBy`, `seenBy`, `dismissedBy` در اعلان‌های عمومی می‌توانند رشد کنند. برخی پاسخ‌های پنل نیز limit ثابت بزرگ دارند و pagination کامل ندارند. برای ترافیک بالا، collection جدا یا TTL/aggregation و pagination cursor پیشنهاد می‌شود.

## Low / Maintainability

### فایل route بسیار بزرگ

`src/routes/api.js` چند مسئولیت دارد. استخراج تدریجی ماژول‌های payment/wallet/order/support توصیه می‌شود، اما refactor گسترده در همین دور به دلیل ریسک مالی انجام نشد.

### QA بصری با fixture

۴۵ ترکیب responsive با CSS و shell واقعی بررسی شد، اما داده‌ها synthetic بودند و hydration/authentication واقعی نبود. صفحات payment result، verification، recovery، return جزئی، analytics تعاملی و modalهای وابسته به DB باید در staging تصویری تست شوند.

### lint و پوشش کد

اسکریپت lint و coverage gate وجود ندارد. syntax check و ۷۱ تست اجرا می‌شوند، ولی این جای lint و integration coverage را نمی‌گیرد.

