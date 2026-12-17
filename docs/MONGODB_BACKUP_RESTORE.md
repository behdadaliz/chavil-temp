# رویه امن پشتیبان‌گیری و بازیابی MongoDB

این رویه هیچ credentialی در فایل یا command history ذخیره نمی‌کند. restore هرگز نباید روی production آزمایش شود.

## پیش‌نیاز

- MongoDB Database Tools هم‌نسخه سازگار با cluster
- یک مقصد backup رمزنگاری‌شده و خارج از سرور برنامه
- یک MongoDB ایزوله مخصوص restore verification
- URIها از secret manager یا variable موقت shell، نه از repository

## Backup

در PowerShell:

```powershell
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$archive = Join-Path $env:TEMP "chavill-$stamp.archive.gz"
mongodump --uri="$env:BACKUP_MONGODB_URI" --archive="$archive" --gzip
if ($LASTEXITCODE -ne 0) { throw "mongodump failed" }
Get-FileHash -Algorithm SHA256 -LiteralPath $archive
```

خروجی archive و SHA-256 را به storage رمزنگاری‌شده منتقل کنید. متغیر `BACKUP_MONGODB_URI` باید فقط برای همان session تنظیم و سپس پاک شود:

```powershell
Remove-Item Env:BACKUP_MONGODB_URI -ErrorAction SilentlyContinue
```

## خوانایی و restore verification

فقط URI یک cluster ایزوله را در `RESTORE_TEST_MONGODB_URI` قرار دهید. namespace مقصد باید اختصاصی و از قبل کنترل‌شده باشد:

```powershell
mongorestore --uri="$env:RESTORE_TEST_MONGODB_URI" --archive="$archive" --gzip --nsFrom="chavill.*" --nsTo="chavill_restore_verify.*" --drop
if ($LASTEXITCODE -ne 0) { throw "mongorestore verification failed" }
```

سپس روی دیتابیس `chavill_restore_verify` موارد زیر را کنترل کنید:

- وجود collectionهای اصلی
- count تقریبی User/Product/Order/Payment/WalletTransaction
- وجود indexهای unique و compound
- نمونه‌برداری referenceهای Order→User و Payment→Order
- سازگاری مجموع ledger با balance کیف پول برای نمونه کنترل‌شده
- startup نسخه staging فقط با همین DB ایزوله

پس از ثبت نتیجه و با تأیید صریح target، دیتابیس verify را از همان cluster ایزوله حذف کنید. هیچ script خودکاری در این مخزن دیتابیس را drop نمی‌کند.

## Retention پیشنهادی

- روزانه: ۱۴ نسخه
- هفتگی: ۸ نسخه
- ماهانه: ۱۲ نسخه
- یک نسخه immutable خارج از حساب اصلی
- restore drill حداقل ماهانه

Retention واقعی باید با RPO/RTO، حجم DB و الزامات قانونی تنظیم شود.

## کنترل failure

- archive صفر بایت یا بدون checksum معتبر پذیرفته نشود.
- failure ابزار باید deployment/rotation را متوقف و alert ایجاد کند.
- backup جدید تا قبل از verify، جای آخرین backup معتبر را نگیرد.
- کلید رمزنگاری backup جدا از storage و با recovery owner مشخص نگهداری شود.
- گزارش هر drill شامل زمان backup، زمان restore، checksum، countها و نتیجه smoke test باشد.

