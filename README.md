# فروشگاه آنلاین چویل

چویل یک فروشگاه آنلاین فارسی، RTL و مینیمال است که با HTML/CSS/JavaScript در فرانت‌اند و Node.js/Express/MongoDB در بک‌اند ساخته شده است. منطق حساس مانند احراز هویت، محاسبه قیمت، پرداخت، کیف پول و دسترسی مدیریتی در سرور انجام می‌شود.

## معماری

- دارایی‌های فرانت‌اند از طریق manifest بک‌اند قابل بررسی و ردیابی هستند.

## امکانات اصلی

- صفحات فارسی و راست‌به‌چپ: خانه، محصولات، جزئیات محصول، سبد خرید، تسویه حساب، ورود، ثبت‌نام، پنل کاربر، پنل مدیریت و نتیجه پرداخت
- احراز هویت با رمز هش‌شده توسط bcrypt و سشن httpOnly
- CSRF، Helmet، CORS محدود، rate limit، پاک‌سازی ورودی و جلوگیری از NoSQL injection
- مدل‌های MongoDB/Mongoose برای کاربران، محصولات، تنوع کالا، برند، دسته‌بندی، سفارش، پرداخت، کیف پول، تراکنش، آدرس، نظر، پرسش محصول، کد تخفیف، روش ارسال، مرجوعی، اعلان، تنظیمات فروشگاه، بنر، لاگ پرداخت، لاگ ورود ناموفق، لاگ مدیر و تیکت
- پرداخت مستقیم زرین‌پال و شارژ کیف پول با request/verify/callback، ثبت PaymentLog و جلوگیری از verify تکراری
- کیف پول با دفترکل تراکنش و اصلاح دستی قابل حسابرسی توسط مدیر
- پنل مدیریت با آمار، مدیریت محصولات، برندها، تنوع‌ها، کاربران، سفارش‌ها، روش‌های ارسال، مرجوعی، دسته‌بندی‌ها، تخفیف‌ها، بنرها، تنظیمات، پرداخت‌ها، نظرات، پرسش‌ها، اعلان‌ها و لاگ‌ها
- آپلود امن تصویر با محدودیت حجم، MIME، پسوند و نام فایل تصادفی
- مسیر سلامت `GET /health`
- SKU و کد کالای یکتا، تگ محصول، SEO fields، فروش ویژه زمان‌دار، مقایسه محصول، علاقه‌مندی‌ها و محصولات اخیراً مشاهده‌شده
- کد رهگیری سفارش، timeline وضعیت سفارش، لینک رهگیری ارسال، یادداشت مشتری، یادداشت خصوصی مدیر، اعلان کاربر، درخواست مرجوعی و هشدار موجودی کم
- شماره سفارش خوانا با قالب `CHV-YYYY-000001`، فاکتور فارسی قابل چاپ و snapshot آدرس تحویل
- محصول draft، پیش‌نمایش محصول برای مدیر، انتشار زمان‌بندی‌شده، تخفیف زمان‌بندی‌شده و alt text تصاویر
- سبد رهاشده، اطلاع‌رسانی موجود شدن کالا، لاگ تغییر قیمت، خروجی CSV، درون‌ریزی CSV و عملیات گروهی محصول
- مدیریت FAQ، پیام‌های تماس، جست‌وجوی هوشمند، ثبت عبارات محبوب جست‌وجو، خبرنامه، صفحات محتوایی قابل مدیریت، جست‌وجوی لاگ مدیر، نشست‌های فعال کاربر و ساختار آماده 2FA مدیر


## Backend-owned assets و manifest

CSS و JavaScript اصلی دیگر به‌عنوان entry مستقیم از `public/css/style.css` و `public/js/app.js` استفاده نمی‌شوند. Shellهای Express لینک‌های CSS را از `cssChunkLinks(version)` می‌گیرند و فقط loader بک‌اندی `/assets/app-loader.js?page=...` را برای JavaScript فراخوانی می‌کنند. فایل‌های HTML داخل `public` فقط fallback بسیار کوچک برای انتقال به route بک‌اندی هستند و محتوای اصلی صفحه‌ها در shell و fragmentهای Express ساخته می‌شود. مسیر `/assets/manifest.json` برای بررسی فعال بودن این معماری در دسترس است و باید `mode: backend-owned-chunks` را نشان دهد.

### تقسیم CSS

- `src/styles/0cfadccd963c6d0ad.css`: پایه‌های global، typography و layout ابتدایی.
- `src/styles/1d343337e164aeb2.css`: کارت‌ها، header/navigation و فرم‌های عمومی.
- `src/styles/1f64ff1451024178.css`: gridها، hero و بخش‌های صفحه خانه.
- `src/styles/5f0a6dcee4e56afcb.css`: محصولات، فیلترها و جزئیات محصول.
- `src/styles/29e0d55049cdd7d4.css`: سبد خرید، checkout و panelهای کاربری.
- `src/styles/93a41de00e82f453.css`: پنل مدیریت و ابزارهای editor/upload.
- `src/styles/262df0ac2310163c.css`: حالت‌های responsive، print و صفحات محتوایی.
- `src/styles/aefbe585773be8e3.css`: تکمیل‌کننده‌های RTL، وضعیت‌ها و polish نهایی.

### تقسیم JavaScript

- `src/client/ad1368115c7c3ae4.js`: bootstrap، ابزارهای مشترک، ناوبری، realtime و helperهای کارت محصول.
- `src/client/680f87f2ec7473c2.js`: hydration صفحه خانه/محصولات/جزئیات محصول، سبد خرید، checkout و پنل کاربر.
- `src/client/93a41de00e82f453.js`: منابع پنل مدیریت، editorها، مدیریت ticketهای ادمین، مقایسه و فاکتور.
- `src/client/262df0ac2310163c.js`: گفت‌وگوی پشتیبانی، نگهداری شناسه تیکت باز، دانلود پیوست خصوصی، پاسخ و بستن تیکت.
- `src/client/aefbe585773be8e3.js`: FAQ، نتیجه پرداخت و bootstrap نهایی اجرای برنامه.

### بهینه‌سازی سرعت لود

Shell بک‌اندی یک CSS بحرانی کوچک را inline می‌کند تا loader اولیه بدون انتظار برای همه stylesheetها نمایش داده شود. لینک‌های preload برای chunkهای JS در head تولید می‌شوند و loader، chunkها را با دانلود موازی و اجرای ترتیبی اضافه می‌کند. پاسخ chunkهای نسخه‌دار با `Cache-Control: public, max-age=31536000, immutable` کش می‌شوند تا بازدیدهای بعدی سریع‌تر باشند.

### پایداری تیکت پشتیبانی

وقتی مهمان یک تیکت پشتیبانی باز دارد، فقط شناسه تیکت در localStorage می‌ماند و bearer token در session سمت سرور نگهداری می‌شود. تا زمان بسته‌شدن تیکت، فرم اولیه پشتیبانی پنهان می‌شود و همان گفت‌وگو با session امن دوباره بارگذاری می‌شود. header قدیمی فقط برای سازگاری نشست‌های قبل از این تغییر پذیرفته می‌شود.

## نشانگر سریع آخرین آپدیت

اگر این بخش را داخل Pull Request یا branch مقصد می‌بینی، یعنی آپدیت backend-owned assets و manifest جدید هم به branch رسیده است. مسیر سریع برای بررسی در سایت: `/assets/manifest.json` و مقدار مورد انتظار: `mode: backend-owned-chunks`.

## پیش‌نیازها

- Node.js نسخه 20 یا جدیدتر
- MongoDB
- حساب زرین‌پال برای محیط تولید یا sandbox برای توسعه

## نصب و اجرای محلی

```bash
npm install
cp .env.example .env
npm run seed
npm start
```

سپس آدرس `http://localhost:3000` را باز کنید.

## متغیرهای محیطی لازم

| نام | توضیح |
| --- | --- |
| `APP_NAME` | نام برنامه، مقدار پیشنهادی `چویل` |
| `APP_URL` | آدرس نهایی سایت بدون اسلش انتهایی |
| `HOST` | آدرس listen سرویس؛ در Runflare مقدار `0.0.0.0` |
| `PORT` | پورتی که سرویس باید روی آن listen کند |
| `NODE_ENV` | در تولید حتماً `production` |
| `CORS_ORIGIN` | دامنه مجاز برای درخواست‌های مرورگر |
| `TRUST_PROXY_HOPS` | تعداد دقیق پراکسی‌های مورد اعتماد؛ پیش‌فرض امن `0` است |
| `SESSION_COOKIE_SAMESITE` | سیاست کوکی سشن؛ پیش‌فرض `lax` است |
| `REDIS_URL` | اتصال Redis برای rate limit اشتراکی در اجرای چند-instance |
| `REQUIRE_SHARED_RATE_LIMIT` | در production چند-instance روی `true` تنظیم شود تا نبود Redis مانع startup شود |
| `MFA_ENCRYPTION_KEY` | کلید base64 مستقل ۳۲ بایتی برای رمزنگاری secretهای TOTP |
| `ENFORCE_ADMIN_MFA` | پس از ثبت MFA همه مدیران روی `true` قرار گیرد |
| `HEALTHCHECK_TOKEN` | توکن لازم برای endpoint آمادگی `/ready` |
| `MONGODB_URI` | connection string دیتابیس MongoDB |
| `MONGO_TRANSACTIONS_ENABLED` | فقط برای replica set یا sharded روی `true`؛ برای MongoDB مستقل `false` |
| `SMS_PROVIDER` | ارائه‌دهنده پیامک: در تولید `smsir` یا `disabled` و در تست محلی `mock` |
| `SESSION_SECRET` | کلید تصادفی حداقل ۳۲ کاراکتری برای سشن |
| `PRIVATE_UPLOAD_PATH` | مسیر خارج از web root برای فایل‌های پشتیبانی |
| `MAX_ADMIN_WALLET_ADJUSTMENT` | سقف مطلق هر اصلاح دستی کیف پول |
| `ZARINPAL_MERCHANT_ID` | شناسه پذیرنده زرین‌پال |
| `ZARINPAL_SANDBOX` | در توسعه `true` و در تولید `false` |
| `ZARINPAL_CALLBACK_URL` | آدرس callback: `https://chavilperfume.com/payment/callback` |
| `CHECKOUT_RESERVATION_MINUTES` | مدت نگه‌داشتن موجودی سفارش هنگام حضور کاربر در درگاه؛ پیش‌فرض `15` دقیقه |
| `UPLOAD_PATH` | مسیر ذخیره فایل‌های آپلودی |
| `SEED_ADMIN_USERNAME` | نام کاربری مدیر اولیه یا مدیری که باید بازنشانی شود |
| `SEED_ADMIN_PASSWORD` | رمز مدیر اولیه یا رمز جدید برای همگام‌سازی حساب مدیر؛ پس از موفقیت عملیات از محیط production حذف شود |
| `DISABLE_LEGACY_ADMIN_USERNAME` | نام‌های کاربری مدیران قدیمی برای مسدودسازی؛ چند نام را با کاما جدا کنید |


### ورود مدیر و بازنشانی امن رمز

اسکریپت seed و ابزار بازنشانی مدیر، نام کاربری را از `SEED_ADMIN_USERNAME` و رمز را از `SEED_ADMIN_PASSWORD` می‌خوانند. رمز در کد هاردکد نمی‌شود و قبل از ذخیره با bcrypt هش می‌شود.

برای ساخت یا بازنشانی مدیر، یک رمز حداقل ۱۴ کاراکتری تنظیم کنید:

```bash
SEED_ADMIN_USERNAME=admin SEED_ADMIN_PASSWORD='<RANDOM-ADMIN-PASSWORD>' npm run admin:reset
```

برای seed کامل داده‌های فروشگاه نیز همین متغیرها را تنظیم کنید:

```bash
SEED_ADMIN_USERNAME=admin SEED_ADMIN_PASSWORD='<RANDOM-ADMIN-PASSWORD>' npm run seed
```

اگر قبلاً مدیر با رمز دیگری ساخته شده باشد، دستور `npm run admin:reset` همان رکورد را با نقش `admin`، وضعیت `active` و هش رمز جدید به‌روزرسانی می‌کند.

هنگام بالا آمدن برنامه، اگر `SEED_ADMIN_USERNAME` و `SEED_ADMIN_PASSWORD` تنظیم باشند، همان حساب مدیر ایجاد یا رمز آن با مقدار محیط همگام می‌شود و نشست‌های قبلی باطل می‌شوند. پس از مشاهده پیام موفقیت در لاگ، متغیرهای seed را از محیط production حذف کنید تا رمز در تنظیمات دائمی هاست باقی نماند. برای اجرای دستی نیز می‌توانید از `npm run admin:reset` استفاده کنید.

## تغییر sandbox/production زرین‌پال

برای تست:

```env
ZARINPAL_SANDBOX=true
ZARINPAL_CALLBACK_URL=http://localhost:3000/payment/callback
```

برای تولید:

```env
NODE_ENV=production
APP_URL=https://chavilperfume.com
CORS_ORIGIN=https://chavilperfume.com
ZARINPAL_SANDBOX=false
ZARINPAL_CALLBACK_URL=https://chavilperfume.com/payment/callback
```

## استقرار روی Runflare

بر اساس مستندات رسمی Runflare، هر وب‌اپ در قالب پروژه ساخته می‌شود، برای بک‌اند Node.js باید سرویس Node.js ایجاد شود، دیتابیس MongoDB می‌تواند به پروژه اضافه شود، و برای ارسال فایل‌ها می‌توان از CLI با دستور `runflare deploy` استفاده کرد. برای MongoDB در Runflare، connection string مطابق الگوی زیر در متغیر `MONGODB_URI` قرار می‌گیرد:

```text
mongodb://mongodb_user:password@service_address/mongodb_db
```

### تنظیمات پیشنهادی Runflare

- Runtime: Node.js
- Node.js version: 20 یا جدیدتر
- Build command: `npm install`
- Start command: `npm start`
- Health check path: `/health`
- Environment: `NODE_ENV=production`

### متغیرهایی که باید در داشبورد Runflare ثبت شوند

```env
APP_NAME=چویل
APP_URL=https://chavilperfume.com
HOST=0.0.0.0
PORT=3000
NODE_ENV=production
CORS_ORIGIN=https://chavilperfume.com
TRUST_PROXY_HOPS=1
SESSION_COOKIE_SAMESITE=lax
MONGODB_URI=mongodb://mongodb_user:password@service_address/chavill?authSource=admin
MONGO_TRANSACTIONS_ENABLED=false
SESSION_SECRET=یک_رشته_طولانی_تصادفی
ZARINPAL_MERCHANT_ID=شناسه_پذیرنده
ZARINPAL_SANDBOX=false
ZARINPAL_CURRENCY=IRT
ZARINPAL_CALLBACK_URL=https://chavilperfume.com/payment/callback
ZARINPAL_DESCRIPTION_PREFIX=پرداخت در فروشگاه چویل
PAYMENT_GATEWAY=zarinpal
WALLET_ENABLED=true
MIXED_PAYMENT_ENABLED=true
UPLOAD_MAX_SIZE_MB=3
UPLOAD_PATH=public/uploads
```

### تصاویر آپلودی در تولید

اگر دیسک سرویس Runflare برای سرویس Node.js شما پایدار نیست یا با deploy جدید پاک می‌شود، تصاویر محصولات را روی فضای ذخیره‌سازی پایدار Runflare یا یک سرویس object storage خارجی نگهداری کنید و آدرس عمومی فایل را در فیلدهای `thumbnail` و `gallery` ذخیره کنید. مسیر محلی `public/uploads` برای توسعه و سرویس‌هایی مناسب است که persistent disk دارند.

### اتصال دامنه اختصاصی

1. دامنه را در پنل Runflare به پروژه/سرویس متصل کنید.
2. رکوردهای DNS اعلام‌شده توسط Runflare را در DNS دامنه تنظیم کنید.
3. پس از فعال شدن دامنه، مقدارهای `APP_URL`، `CORS_ORIGIN` و `ZARINPAL_CALLBACK_URL` را به دامنه اختصاصی تغییر دهید.
4. همان callback را در پنل زرین‌پال نیز ثبت کنید.

## چک‌لیست نهایی استقرار

1. ساخت پروژه Runflare
2. ساخت سرویس Node.js
3. تنظیم متغیرهای محیطی
4. اتصال MongoDB و ثبت `MONGODB_URI`
5. ثبت شناسه پذیرنده زرین‌پال
6. تنظیم callback زرین‌پال
7. deploy پروژه
8. بررسی `/health`
9. اجرای seed برای مدیر اولیه و محصولات نمونه
10. تست ثبت‌نام و ورود
11. تست پنل مدیریت
12. تست ساخت محصول و آپلود تصویر
13. تست سبد خرید و تسویه حساب
14. تست شارژ کیف پول
15. تست callback موفق و ناموفق زرین‌پال
16. اتصال دامنه اختصاصی
17. فعال‌سازی `NODE_ENV=production` و بررسی کوکی امن

## چک‌لیست تست دستی

- ثبت‌نام، ورود، خروج، فراموشی رمز و تغییر رمز
- مشاهده لیست محصولات، فیلتر برند/قیمت/فروش ویژه، مرتب‌سازی و جزئیات محصول
- افزودن به سبد خرید، تغییر تعداد، حذف محصول و کد تخفیف
- checkout با روش ارسال، کد تخفیف، پرداخت آنلاین، کیف پول و پرداخت ترکیبی
- callback لغوشده، موفق و تکراری زرین‌پال، سپس مشاهده و چاپ فاکتور
- شارژ کیف پول و مشاهده دفترکل تراکنش‌ها
- دسترسی غیرمجاز به مسیرهای کاربر و مدیر
- ساخت/ویرایش/حذف محصول و دسته‌بندی توسط مدیر
- تغییر وضعیت سفارش، مشاهده timeline، ثبت کد و لینک رهگیری، یادداشت خصوصی، بررسی مرجوعی و مشاهده لاگ مدیریتی
- واکنش‌گرایی در موبایل و RTL بودن همه صفحه‌ها


## قابلیت‌های پیشرفته اضافه‌شده

- شماره سفارش با سرویس شمارنده پایدار از مدل `Counter` ساخته می‌شود تا قابل خواندن و پیگیری باشد.
- فاکتور سفارش از مسیرهای `/api/orders/:id/invoice` و `/api/admin/orders/:id/invoice` قابل دریافت است و صفحه `/invoice.html` نسخه قابل چاپ ارائه می‌دهد.
- محصولات می‌توانند در وضعیت draft یا scheduled باشند و فقط محصولات active با زمان انتشار معتبر در فروشگاه عمومی نمایش داده می‌شوند.
- تغییر قیمت محصول در `PriceChangeLog` ثبت می‌شود و مدیر می‌تواند خروجی CSV محصولات را دریافت یا CSV معتبر را درون‌ریزی کند.
- پیام‌های تماس، FAQ، صفحات محتوایی، خبرنامه و عبارات جست‌وجوی محبوب از دیتابیس خوانده و در پنل مدیریت از منابع `contactMessages`، `faq`، `pages`، `newsletter` و `searches` قابل مدیریت هستند.
- صفحه اصلی از مسیر `/api/home` تغذیه می‌شود و بنرها، دسته‌بندی‌ها، محصولات منتخب، جدیدترین‌ها، پرفروش‌ها، تخفیف‌ها، فروش فوری، برندها، FAQ و نظرها را پویا نمایش می‌دهد.
