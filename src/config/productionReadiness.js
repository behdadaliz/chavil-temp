function originOf(value) {
  try {
    return new URL(String(value || '')).origin;
  } catch {
    return '';
  }
}

function productionWarnings(env) {
  if (!env.isProduction) return [];
  const warnings = [];
  const appOrigin = originOf(env.appUrl);
  const callbackOrigin = originOf(env.zarinpal?.callbackUrl);
  if (!appOrigin || !appOrigin.startsWith('https://')) warnings.push('APP_URL باید در تولید یک آدرس HTTPS معتبر باشد');
  if (!env.corsOrigins?.includes(appOrigin)) warnings.push('CORS_ORIGIN باید دامنه اصلی APP_URL را شامل شود');
  if (!env.healthcheckToken) warnings.push('HEALTHCHECK_TOKEN برای endpoint آمادگی تنظیم نشده است');
  if (env.zarinpal?.sandbox) warnings.push('درگاه زرین‌پال هنوز در حالت sandbox است');
  if (!env.zarinpal?.merchantId) warnings.push('شناسه پذیرنده زرین‌پال تنظیم نشده است');
  if (!callbackOrigin || callbackOrigin !== appOrigin) warnings.push('دامنه callback زرین‌پال با APP_URL یکسان نیست');
  if (env.smsProvider === 'mock') warnings.push('ارائه‌دهنده mock پیامک نباید در تولید استفاده شود');
  if (env.smsProvider === 'disabled') warnings.push('ارسال پیامک غیرفعال است و ثبت‌نام یا بازیابی حساب انجام نمی‌شود');
  if (env.smsProvider === 'smsir' && !env.smsIr?.apiKey) warnings.push('SMS_PROVIDER روی smsir است اما کلید API تنظیم نشده است');
  if (env.smsProvider === 'smsir' && !env.smsIr?.verifyTemplateId) warnings.push('شناسه قالب ارسال سریع SMS.ir برای کدهای تأیید تنظیم نشده است');
  if (env.smsProvider === 'smsir' && !env.smsIr?.lineNumber) warnings.push('شماره خط SMS.ir برای اطلاعیه‌ها و پیام‌های عادی تنظیم نشده است');
  if (!env.requireSharedRateLimit) warnings.push('در استقرار چندنمونه‌ای REQUIRE_SHARED_RATE_LIMIT باید فعال باشد');
  if (!env.mongoTransactionsEnabled) warnings.push('تراکنش MongoDB غیرفعال است؛ تضمین اتمی چندسندی محدود می‌ماند');
  return warnings;
}

module.exports = { productionWarnings };
