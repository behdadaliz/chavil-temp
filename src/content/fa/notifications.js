const sms = Object.freeze({
  otp: (code) => `چویل\nکد تأیید شما: ${code}\nاین کد تا ۱۰ دقیقه معتبر است و نباید در اختیار دیگران قرار بگیرد.`,
  abandonedCart: 'محصولات سبد خریدتان هنوز باقی مانده‌اند. برای ادامه خرید وارد حساب چویل شوید.',
  paymentConfirmed: (orderNumber) => `پرداخت سفارش ${orderNumber} تأیید شد. وضعیت سفارش را از حساب کاربری پیگیری کنید.`
});

module.exports = { sms };
