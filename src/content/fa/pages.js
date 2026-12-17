const pages = Object.freeze({
  home: Object.freeze({
    heroTitle: 'عطر مناسب خود را ساده‌تر پیدا کنید',
    newsletterTitle: 'از خبرهای چویل باخبر شوید',
    newsletterDescription: 'اطلاعیه‌های فروشگاه از طریق شماره موبایل یا ایمیل ثبت‌شده در حساب شما ارسال می‌شوند.'
  }),
  auth: Object.freeze({
    loginDescription: 'برای دیدن سفارش‌ها و ادامه خرید، وارد حساب شوید.',
    registerDescription: 'اطلاعات اصلی را وارد کنید؛ در مرحله بعد شماره موبایل شما تأیید می‌شود.'
  }),
  support: Object.freeze({
    title: 'چطور می‌توانیم کمک کنیم؟',
    description: 'موضوع و توضیحات را بنویسید. ادامه گفت‌وگو در همین صفحه نمایش داده می‌شود.',
    availability: 'گفت‌وگوی پشتیبانی'
  }),
  checkout: Object.freeze({
    title: 'ثبت سفارش',
    description: 'نشانی، روش ارسال و شیوه پرداخت را بررسی کنید.'
  })
});

module.exports = { pages };
