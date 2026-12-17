const brand = Object.freeze({
  name: 'چویل',
  descriptor: 'فروشگاه اینترنتی عطر',
  footerTitle: 'انتخاب عطر، ساده‌تر و آگاهانه‌تر',
  footerDescription: 'محصولات را بررسی و مقایسه کنید و عطر مناسب خود را با اطلاعات روشن انتخاب کنید.'
});

const navigation = Object.freeze({
  home: 'خانه',
  products: 'محصولات',
  specialSale: 'فروش ویژه',
  compare: 'مقایسه',
  support: 'پشتیبانی',
  account: 'حساب کاربری',
  cart: 'سبد خرید'
});

const actions = Object.freeze({
  viewProducts: 'مشاهده محصولات',
  addToCart: 'افزودن به سبد خرید',
  chooseVolumeAndAdd: 'انتخاب حجم و افزودن به سبد خرید',
  continueShopping: 'ادامه خرید',
  continueOrder: 'ادامه ثبت سفارش',
  submitOrder: 'ثبت سفارش و ادامه پرداخت',
  saveChanges: 'ذخیره تغییرات',
  saveForLater: 'ذخیره برای بعد',
  retry: 'تلاش دوباره',
  signIn: 'ورود به حساب',
  createAccount: 'ساخت حساب',
  contactSupport: 'گفت‌وگو با پشتیبانی'
});

const labels = Object.freeze({
  address: 'نشانی',
  mobile: 'شماره موبایل',
  email: 'ایمیل',
  password: 'رمز عبور',
  username: 'نام کاربری',
  order: 'سفارش',
  payment: 'پرداخت',
  wallet: 'کیف پول',
  notification: 'اعلان'
});

const emptyStates = Object.freeze({
  products: 'محصولی با این مشخصات پیدا نشد.',
  sectionProducts: 'در حال حاضر محصولی برای این بخش نداریم.',
  featured: 'در حال حاضر محصولی برای پیشنهاد نداریم.',
  newest: 'محصول تازه‌ای برای نمایش نداریم.',
  bestSelling: 'هنوز محصول پرفروشی ثبت نشده است.',
  discounted: 'در حال حاضر محصول تخفیف‌داری نداریم.',
  flashSale: 'در حال حاضر فروش فوری فعالی نداریم.',
  cartTitle: 'سبد خرید شما هنوز خالی است.',
  cartDescription: 'محصولات را ببینید و انتخاب خود را به سبد خرید اضافه کنید.',
  savedForLater: 'هنوز محصولی برای بعد ذخیره نکرده‌اید.',
  orders: 'هنوز سفارشی ثبت نکرده‌اید.',
  notifications: 'اعلان تازه‌ای ندارید.',
  relatedProducts: 'محصول مرتبطی برای نمایش نداریم.'
});

module.exports = { brand, navigation, actions, labels, emptyStates };
