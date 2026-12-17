# چک‌لیست انتشار تولید چویل

هیچ مقدار محرمانه‌ای در این سند قرار ندهید. secretها باید فقط در secret manager محیط استقرار نگهداری شوند.

## ۱. تنظیمات و secretها

- [ ] `NODE_ENV=production`
- [ ] `APP_URL=https://chavilperfume.com`
- [ ] `CORS_ORIGIN=https://chavilperfume.com`
- [ ] `HOST`, `PORT` مطابق قرارداد پلتفرم
- [ ] `SESSION_SECRET` تصادفی و حداقل ۳۲ کاراکتر
- [ ] `JWT_SECRET` در صورت استفاده توسط deployment/نسخه سازگار، تصادفی و مستقل
- [ ] `MFA_ENCRYPTION_KEY` کلید base64 معتبر ۳۲ بایتی
- [ ] `ADMIN_PANEL_PATH` خصوصی و مطابق validation برنامه
- [ ] رمزهای seed/admin پس از provisioning از محیط حذف یا rotate شوند
- [ ] `HEALTHCHECK_TOKEN` تصادفی برای health جزئیات‌دار
- [ ] تمام secretهایی که قبلاً در پیام، log یا فایل ناامن دیده شده‌اند rotate شوند

## ۲. MongoDB

- [ ] `MONGODB_URI` فقط از secret manager
- [ ] replica set یا cluster دارای transaction فعال شود
- [ ] `MONGO_TRANSACTIONS_ENABLED=true` فقط پس از تأیید topology
- [ ] کاربر DB حداقل دسترسی لازم را داشته باشد
- [ ] TLS و authentication روشن باشد
- [ ] connection limit و timeout با ظرفیت instance هماهنگ باشد
- [ ] چون production `autoIndex=false` است، index migration قبل از ترافیک اجرا و کنترل شود
- [ ] ایندکس‌های unique روی `payments.authority`, `(gateway, refId)` و operation key ledger موجود باشند
- [ ] ایندکس‌ها با `db.<collection>.getIndexes()` و planهای مهم با `explain("executionStats")` تأیید شوند

## ۳. پرداخت و کیف پول

- [ ] `ZARINPAL_MERCHANT_ID` واقعی و متعلق به دامنه
- [ ] `ZARINPAL_SANDBOX=false` فقط پس از تست کامل sandbox
- [ ] واحد `ZARINPAL_CURRENCY` با قرارداد gateway و نمایش IRT هماهنگ باشد
- [ ] `ZARINPAL_CALLBACK_URL=https://chavilperfume.com/payment/callback`
- [ ] callback پشت proxy بدون rewrite اشتباه query کار کند
- [ ] idempotency checkout/deposit/wallet-adjust در smoke test تأیید شود
- [ ] reconciliation روزانه Payment/Order/WalletTransaction تعریف شود
- [ ] alert برای paymentهای طولانی در `pending`/`verifying` تعریف شود
- [ ] انتشار مالی بدون replica set فقط با پذیرش صریح ریسک انجام شود

## ۴. ایمیل و SMS

- [ ] SMTP host/port/secure/password از secret manager
- [ ] mailbox واقعی `no-reply@chavilperfume.com` روی سرویس ایمیل ساخته و برای `SMTP_USER` و `SMTP_FROM` تأیید شود
- [ ] SPF، DKIM و DMARC دامنه بررسی شود
- [ ] ارسال آزمایشی به mailbox کنترل‌شده و بررسی Inbox/Spam انجام شود
- [ ] `SMS_PROVIDER=smsir` فقط با API key و line number معتبر
- [ ] در تولید از `SMS_PROVIDER=mock` استفاده نشود
- [ ] در صورت عدم آماده‌بودن SMS، `SMS_PROVIDER=disabled`
- [ ] timeout، نرخ مجاز provider و مانیتور شکست ارسال بررسی شود

## ۵. شبکه، proxy و session

- [ ] HTTPS اجباری و HSTS در edge
- [ ] `TRUST_PROXY_HOPS` دقیقاً برابر تعداد proxyهای قابل اعتماد
- [ ] headerهای forwarded فقط توسط proxy کنترل‌شده بازنویسی شوند
- [ ] cookie امن، HttpOnly و SameSite مناسب دامنه
- [ ] websocket لازم نیست؛ realtime این نسخه SSE است و `/api/realtime` باید streaming را عبور دهد
- [ ] buffering proxy برای SSE خاموش و timeout مناسب باشد
- [ ] `REDIS_URL` برای rate limit مشترک در چند instance
- [ ] `REQUIRE_SHARED_RATE_LIMIT=true` در deployment چند instance

## ۶. upload و storage

- [ ] `UPLOAD_PATH` و `PRIVATE_UPLOAD_PATH` روی storage پایدار
- [ ] دسترسی فایل خصوصی فقط از route مجاز
- [ ] MIME signature، اندازه و extension در staging تست شود
- [ ] backup storage و lifecycle policy تعریف شود
- [ ] CDN فقط برای asset عمومی و با headerهای امن

## ۷. backup و restore

- [ ] دستورالعمل `docs/MONGODB_BACKUP_RESTORE.md` اجرا شود
- [ ] backup رمزنگاری‌شده و خارج از همان سرور نگهداری شود
- [ ] checksum و manifest هر backup ثبت شود
- [ ] retention روزانه/هفتگی/ماهانه تعریف شود
- [ ] restore روی دیتابیس ایزوله staging واقعاً اجرا و اعتبارسنجی شود
- [ ] زمان RPO/RTO ثبت و تمرین recovery دوره‌ای انجام شود

## ۸. process و مانیتورینگ

- [ ] process manager یا orchestrator با restart policy و shutdown grace حداقل ۱۵ ثانیه
- [ ] health عمومی و health محافظت‌شده مانیتور شود
- [ ] logها ساختاریافته، با requestId و بدون secret
- [ ] alert برای 5xx، latency، DB disconnect، gateway failure و queue/job failure
- [ ] clock/NTP همه instanceها هماهنگ
- [ ] ظرفیت memory/CPU و محدودیت upload/body پایش شود

## ۹. قبل و بعد از deployment

- [ ] `npm ci`
- [ ] `npm run check`
- [ ] `npm test`
- [ ] migration/index verification
- [ ] smoke: خانه، محصولات، محصول، ورود، سبد و checkout sandbox
- [ ] smoke authenticated: سفارش، کیف پول، اعلان، تیکت و پنل مدیر
- [ ] callback تکراری sandbox و قطع شبکه شبیه‌سازی شود
- [ ] rollback نسخه قبلی و سازگاری schema تأیید شود
- [ ] پس از deploy، نرخ خطا و paymentهای pending حداقل یک چرخه کامل پایش شود
