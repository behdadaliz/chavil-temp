# راه‌اندازی Google Search Console برای چویل

## پیش‌نیاز انتشار

- مقدار `APP_URL` در محیط Production باید دقیقاً `https://chavilperfume.com` باشد.
- این دو نشانی باید بدون ورود در دسترس باشند:
  - `https://chavilperfume.com/robots.txt`
  - `https://chavilperfume.com/sitemap.xml`
- محصول فقط وقتی وارد نقشه سایت می‌شود که وضعیت آن `active` باشد، حذف نشده باشد و زمان انتشار آن رسیده باشد.

## افزودن دامنه

1. وارد [Google Search Console](https://search.google.com/search-console/) شوید.
2. از Property selector گزینه **Add property** را انتخاب کنید.
3. نوع **Domain** را انتخاب و فقط `chavilperfume.com` را وارد کنید؛ `https://` یا مسیر صفحه را ننویسید.
4. رکورد TXT نمایش‌داده‌شده توسط گوگل را بدون تغییر در بخش DNS دامنه اضافه کنید.
5. پس از انتشار DNS، در Search Console گزینه **Verify** را بزنید. رکورد تأیید را بعداً حذف نکنید.

## ثبت نقشه سایت

1. در Property دامنه، بخش **Indexing > Sitemaps** را باز کنید.
2. در کادر Add a new sitemap فقط `sitemap.xml` را وارد و Submit کنید.
3. وضعیت باید به **Success** برسد. در صورت خطا، ابتدا خود آدرس نقشه سایت و سپس Live Test را بررسی کنید.

نقشه سایت به‌صورت زنده از دیتابیس ساخته می‌شود؛ بنابراین برای محصول تازه لازم نیست دامنه یا Endpoint دیگری در Search Console اضافه شود. با فعال‌شدن محصول، URL، تاریخ آخرین تغییر و تصاویر آن خودکار وارد همان `sitemap.xml` می‌شوند.

## اولین بررسی‌ها

در URL Inspection این صفحه‌ها را جداگانه بررسی کنید:

- `https://chavilperfume.com/`
- `https://chavilperfume.com/products`
- `https://chavilperfume.com/login`
- URL یکی از محصولات فعال

برای هر مورد ابتدا **Test live URL** را اجرا کنید. اگر قابل ایندکس بود، فقط بار اول یا پس از تغییر مهم **Request indexing** را بزنید. برای همه محصولات این کار را تکرار نکنید؛ نقشه سایت برای تعداد زیاد URL روش مناسب‌تری است.

## گزارش‌هایی که باید کنترل شوند

- **Page indexing:** صفحات ایندکس‌شده، Crawl شده ولی ایندکس‌نشده و خطاهای Canonical
- **Sitemaps:** موفق‌بودن دریافت نقشه و تعداد URLهای شناخته‌شده
- **Enhancements > Products / Merchant listings:** خطا یا هشدار داده ساختاریافته محصولات
- **Core Web Vitals:** کیفیت نمایش موبایل و دسکتاپ
- **Security issues** و **Manual actions:** باید خالی باشند

## لینک‌های زیر نتیجه برند

Sitelinkها به‌صورت خودکار توسط گوگل انتخاب می‌شوند و دکمه‌ای برای افزودن دستی آن‌ها وجود ندارد. در کد چویل عنوان‌ها، لینک‌های داخلی، Breadcrumb و فهرست بخش‌های اصلی تقویت شده‌اند؛ با این حال نمایش و ترتیب نهایی آن‌ها در اختیار گوگل است.

