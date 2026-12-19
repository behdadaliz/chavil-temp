/* Chavill shared Iranian Provinces & Cities dataset, validation, and searchable cascading selector (UMD: Node + Browser). */
(function initIranLocations(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (typeof window !== 'undefined') {
    window.ChavilIranLocations = api;
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function buildIranLocations() {
  'use strict';

  const RAW_PROVINCE_CITIES = {
    'آذربایجان شرقی': [
      'آذرشهر', 'اسکو', 'اهر', 'ایلخچی', 'باسمنج', 'بخشایش', 'بستان‌آباد', 'بناب', 'بناب مرند', 'تبریز',
      'ترک', 'ترکمانچای', 'تسوج', 'تیکمه‌داش', 'جلفا', 'خاروانا', 'خامنه', 'خراجو', 'خسروشاه', 'خمارلو',
      'خواجه', 'دوزدوزان', 'زرنق', 'زنوز', 'سراب', 'سردرود', 'سه‌ند', 'سیس', 'سیه‌رود', 'شبستر',
      'شربیان', 'شرفخانه', 'شندآباد', 'صوفیان', 'عجب‌شیر', 'قره‌آغاج', 'کشکسرای', 'کلوانق', 'کلیبر', 'کوزه‌کنان',
      'گوگان', 'لیلان', 'مراغه', 'مرند', 'ملکان', 'ممقان', 'مهربان', 'میانه', 'نظرکهریزی', 'وایقان',
      'ورزقان', 'هادی‌شهر', 'هریس', 'هشترود', 'هوراند', 'یامچی'
    ],
    'آذربایجان غربی': [
      'آواجیق', 'ارومیه', 'اشنویه', 'ایواوغلی', 'باروق', 'بازرگان', 'بوکان', 'پلدشت', 'پیرانشهر', 'تازه‌شهر',
      'تکاب', 'چهاربرج', 'خلیفان', 'خوی', 'دیزج دیز', 'ربط', 'زرآباد', 'سردشت', 'سرو', 'سلماس',
      'سیلوانه', 'سیمینه', 'سیه‌چشمه', 'شاهین‌دژ', 'شوط', 'فیرورق', 'قره‌ضیاءالدین', 'قطور', 'قوشچی', 'کشاورز',
      'گردکشانه', 'ماکو', 'محمودآباد', 'مرگنلر', 'مهاباد', 'میاندوآب', 'میرآباد', 'نازک علیا', 'نالوس', 'نقده',
      'نوشین‌شهر'
    ],
    'اردبیل': [
      'آبی‌بیگلو', 'اردبیل', 'اصلاندوز', 'بیله‌سوار', 'پارس‌آباد', 'تازه‌کند', 'تازه‌کند انگوت', 'جعفرآباد', 'خلخال', 'رضی',
      'سرعین', 'عنبران', 'فخرآباد', 'قصابه', 'کلور', 'کوراییم', 'گرمی', 'گیوی', 'لاهرود', 'مرادلو',
      'مشگین‌شهر', 'نمین', 'نیر', 'هشتجین', 'هیر'
    ],
    'اصفهان': [
      'آران و بیدگل', 'ابریشم', 'ابوزیدآباد', 'اردستان', 'اژیه', 'اصفهان', 'افوس', 'انارک', 'ایمانشهر', 'بادرود',
      'باغ‌بهادران', 'بافران', 'برزک', 'برف‌انبار', 'بهاران‌شهر', 'بهارستان', 'بوئین و میاندشت', 'پیربکران', 'تودشک', 'تیران',
      'جندق', 'جوزدان', 'جوشقان و کامو', 'چادگان', 'چرمهین', 'چمگردان', 'حبیب‌آباد', 'حسن‌آباد', 'حنا', 'خالدآباد',
      'خمینی‌شهر', 'خوانسار', 'خور', 'خورزوق', 'داران', 'دامنه', 'درچه', 'دستگرد', 'دهاقان', 'دهق',
      'دولت‌آباد', 'دیزیچه', 'رزوه', 'رضوانشهر', 'زاینده‌رود', 'زرین‌شهر', 'زواره', 'زیباشهر', 'سده لنجان', 'سفیدشهر',
      'سگزی', 'سمیرم', 'شاپورآباد', 'شاهین‌شهر', 'شهرضا', 'طالخونچه', 'عسگران', 'علویجه', 'فرخی', 'فریدون‌شهر',
      'فلاورجان', 'فولادشهر', 'قمصر', 'قهجاورستان', 'قهدریجان', 'کاشان', 'کرکوند', 'کلیشاد و سودرجان', 'کمشچه', 'کمه',
      'کهریزسنگ', 'کوشک', 'کوهپایه', 'گرگاب', 'گزبرخوار', 'گلپایگان', 'گلدشت', 'گلشهر', 'گوگد', 'لای‌بید',
      'مبارکه', 'مجلسی', 'محمدآباد', 'مشکات', 'منظریه', 'مهاباد', 'میمه', 'نائین', 'نجف‌آباد', 'نصرآباد',
      'نطنز', 'نوش‌آباد', 'نیاسر', 'نیک‌آباد', 'هرند', 'ورزنه', 'ورنامخواست', 'وزوان', 'ونک'
    ],
    'البرز': [
      'آسارا', 'اشتهارد', 'تنکمان', 'چهارباغ', 'طالقان', 'کرج', 'کمال‌شهر', 'کوهسار', 'گرمدره', 'ماهدشت',
      'محمدشهر', 'مشکین‌دشت', 'نظرآباد', 'هشتگرد', 'شهر جدید مهستان'
    ],
    'ایلام': [
      'آبدانان', 'آسمان‌آباد', 'ارکواز', 'ایلام', 'ایوان', 'بدره', 'پهله', 'توحید', 'چوار', 'دره‌شهر',
      'دلگشا', 'دهلران', 'زرنه', 'سراب‌باغ', 'سرابله', 'صالح‌آباد', 'لومار', 'ماژین', 'مورموری', 'موسیان',
      'مهران', 'میمه', 'بلاوه'
    ],
    'بوشهر': [
      'آب‌پخش', 'آبدان', 'امام حسن', 'انارستان', 'اهرم', 'برازجان', 'بردخون', 'بردستان', 'بندر دیلم', 'بندر دیر',
      'بندر ریگ', 'بندر عسلویه', 'بندر کنگان', 'بندر گناوه', 'بنک', 'بوشهر', 'بوشکان', 'تنگ ارم', 'جم', 'چغادک',
      'خارک', 'خورموج', 'دالکی', 'دلوار', 'دوراهک', 'ریز', 'سعدآباد', 'سیراف', 'شبانکاره', 'شنبه',
      'عالی‌شهر', 'کاکی', 'کلمه', 'نخل تقی', 'وحدتیه'
    ],
    'تهران': [
      'آبسرد', 'آبعلی', 'ارجمند', 'اسلام‌شهر', 'اندیشه', 'باغستان', 'باقرشهر', 'بومهن', 'پاکدشت', 'پردیس',
      'پیشوا', 'تجریش', 'تهران', 'جوادآباد', 'چهاردانگه', 'حسن‌آباد', 'دماوند', 'رباط‌کریم', 'رودهن', 'ری',
      'شاهدشهر', 'شریف‌آباد', 'شمشک', 'شهریار', 'صالحیه', 'صباشهر', 'صفادشت', 'فردوسیه', 'فرون‌آباد', 'فشم',
      'فیروزکوه', 'قدس', 'قرچک', 'قیامدشت', 'کهریزک', 'کیلان', 'گلستان', 'لواسان', 'ملارد', 'نسیم‌شهر',
      'نصیرشهر', 'وحیدیه', 'ورامین', 'پرند'
    ],
    'چهارمحال و بختیاری': [
      'آلونی', 'اردل', 'باباحیدر', 'بازفت', 'بروجن', 'بلداجی', 'بن', 'پردنجان', 'جونقان', 'چلگرد',
      'چم‌زین', 'دستنا', 'دشتک', 'سامان', 'سردشت', 'سفیددشت', 'سودجان', 'سورشجان', 'شلمزار', 'شهرکرد',
      'طاقانک', 'فارسان', 'فرادنبه', 'فرخ‌شهر', 'کاج', 'کیان', 'گندمان', 'گهرو', 'لردگان', 'مال‌خلیفه',
      'منج', 'ناغان', 'نافچ', 'نقنه', 'هارونی', 'هفشجان', 'وردنجان'
    ],
    'خراسان جنوبی': [
      'آرین‌شهر', 'آیسک', 'ارسک', 'اسدیه', 'اسفدن', 'اسلامیه', 'بشرویه', 'بیرجند', 'حاجی‌آباد', 'خضری دشت‌بیاض',
      'خوسف', 'دیهوک', 'زهان', 'سرایان', 'سربیشه', 'سه‌قلعه', 'شوسف', 'طبس', 'طبس مسینا', 'عشق‌آباد',
      'فردوس', 'قاین', 'قهستان', 'گزیک', 'محمدشهر', 'مود', 'نهبندان', 'نیمبلوک'
    ],
    'خراسان رضوی': [
      'احمدآباد صولت', 'انابد', 'باجگیران', 'باخرز', 'بار', 'بایگ', 'بجستان', 'بردسکن', 'بیدخت', 'تایباد',
      'تربت جام', 'تربت حیدریه', 'جغتای', 'جنگل', 'چاپشلو', 'چکنه', 'چناران', 'خرو', 'خلیل‌آباد', 'خواف',
      'داورزن', 'درگز', 'درود', 'دولت‌آباد', 'رباط سنگ', 'رشتخوار', 'رضویه', 'روداب', 'ریوش', 'سبزوار',
      'سرخس', 'سفیدسنگ', 'سلامی', 'سلطان‌آباد', 'سنگان', 'شادمهر', 'شاندیز', 'ششتمد', 'شهرآباد', 'شهرزو',
      'صالح‌آباد', 'طرقبه', 'عشق‌آباد', 'فرهادگرد', 'فریمان', 'فیروزه', 'فیض‌آباد', 'قاسم‌آباد', 'قدمگاه', 'قلندرآباد',
      'قوچان', 'کاخک', 'کاریز', 'کاشمر', 'کدکن', 'کلات', 'کندر', 'گلمکان', 'گناباد', 'لطف‌آباد',
      'مزدآوند', 'مشهد', 'مشهد ریزه', 'ملک‌آباد', 'نشتیفان', 'نصرآباد', 'نقاب', 'نوخندان', 'نیشابور', 'نیل‌شهر',
      'همت‌آباد', 'یونسی', 'گلبهار'
    ],
    'خراسان شمالی': [
      'آشخانه', 'آوا', 'اسفراین', 'ایور', 'بجنورد', 'پیش‌قلعه', 'تیتکانلو', 'جاجرم', 'حصار گرمخان', 'درق',
      'راز', 'سنخواست', 'شوقان', 'شیروان', 'صفی‌آباد', 'فاروج', 'قاضی', 'قوشخانه', 'گرمه', 'لوجلی',
      'زیارت'
    ],
    'خوزستان': [
      'آبادان', 'آغاجاری', 'اروندکنار', 'الوان', 'الهایی', 'امیدیه', 'اندیکا', 'اندیمشک', 'اهواز', 'ایذه',
      'باغ‌ملک', 'بستان', 'بندر امام خمینی', 'بندر ماهشهر', 'بهبهان', 'ترکالکی', 'جایزان', 'جنت‌مکان', 'چغامیش', 'چمران',
      'چویبده', 'حسینیه', 'حمزه', 'حمیدیه', 'خرمشهر', 'دارخوین', 'دزآب', 'دزفول', 'دهدز', 'رامشیر',
      'رامهرمز', 'رفیع', 'زهره', 'سالند', 'سرداران', 'سردشت', 'سماله', 'سوسنگرد', 'شادگان', 'شاوور',
      'شرافت', 'شوش', 'شوشتر', 'شیبان', 'صالح‌شهر', 'صفی‌آباد', 'صیدون', 'قلعه تل', 'قلعه خواجه', 'کوت سیدنعیم',
      'کوت عبدالله', 'گتوند', 'گوریه', 'لالی', 'مسجدسلیمان', 'مقاومت', 'ملاثانی', 'منصوریه', 'میانرود', 'مینوشهر',
      'هفتگل', 'هندیجان', 'هویزه', 'ویس'
    ],
    'زنجان': [
      'آب‌بر', 'ابهر', 'ارمغانخانه', 'چورزق', 'حلب', 'خرمدره', 'دندی', 'زرین‌آباد', 'زرین‌رود', 'زنجان',
      'سجاس', 'سلطانیه', 'سهرورد', 'صائین‌قلعه', 'قیدار', 'گرماب', 'ماه‌نشان', 'نوربهار', 'نیک‌پی', 'هیدج'
    ],
    'سمنان': [
      'آرادان', 'امیرآباد', 'امیریه', 'ایوانکی', 'بسطام', 'بیارجمند', 'دامغان', 'درجزین', 'دیباج', 'رودیان',
      'سرخه', 'سمنان', 'شاهرود', 'شهمیرزاد', 'کلاته', 'کلاته خیج', 'کهن‌آباد', 'گرمسار', 'مجن', 'مهدی‌شهر',
      'میامی'
    ],
    'سیستان و بلوچستان': [
      'ادیمی', 'اسپکه', 'ایرانشهر', 'بزمان', 'بمپور', 'بنت', 'بنجار', 'پیشین', 'جالق', 'چابهار',
      'خاش', 'دوست‌محمد', 'راسک', 'زابل', 'زابلی', 'زاهدان', 'زهک', 'سراوان', 'سرباز', 'سوران',
      'سیرکان', 'علی‌اکبر', 'فنوج', 'قصرقند', 'کنارک', 'گشت', 'گلمورتی', 'محمدآباد', 'محمدان', 'محمدی',
      'میرجاوه', 'نصرت‌آباد', 'نگور', 'نوک‌آباد', 'نیک‌شهر', 'هیدوچ', 'زرآباد'
    ],
    'فارس': [
      'آباده', 'آباده طشک', 'اردکان', 'ارسنجان', 'استهبان', 'اشکنان', 'افزر', 'اقلید', 'امام‌شهر', 'اهل',
      'اوز', 'ایج', 'ایزدخواست', 'باب‌انار', 'بالاده', 'بنارویه', 'بهمن', 'بوانات', 'بیرم', 'بیضا',
      'جنت‌شهر', 'جهرم', 'جویم', 'حاجی‌آباد', 'حسامی', 'حسن‌آباد', 'خانیمن', 'خاوران', 'خرامه', 'خشت',
      'خنج', 'خور', 'خومه زار', 'داراب', 'داریان', 'دبیران', 'دژکرد', 'دهرم', 'دوبرجی', 'دوزه',
      'رامجرد', 'رونیز', 'زاهدشهر', 'زرقان', 'سده', 'سروستان', 'سعادت‌شهر', 'سورمق', 'سیدان', 'ششده',
      'شهر پیر', 'شهر جدید صدرا', 'شیراز', 'صغاد', 'صفاشهر', 'علامرودشت', 'فدامی', 'فراشبند', 'فسا', 'فیروزآباد',
      'قائمیه', 'قادرآباد', 'قطب‌آباد', 'قطرویه', 'قیر', 'کارزین', 'کازرون', 'کامفیروز', 'کره‌ای', 'کنارتخته',
      'کوار', 'کوپن', 'کوهنجان', 'گراش', 'گله‌دار', 'لار', 'لامرد', 'لپویی', 'لطیفی', 'مادرسلیمان',
      'مرودشت', 'مشکان', 'مصیری', 'مهر', 'میمند', 'نوبندگان', 'نوجین', 'نودان', 'نورآباد', 'نی‌ریز',
      'وراوی', 'هماشهر'
    ],
    'قزوین': [
      'آبگرم', 'آبیک', 'آوج', 'ارداق', 'اسفرورین', 'اقبالیه', 'الوند', 'بوئین‌زهرا', 'بیدستان', 'تاکستان',
      'خاکعلی', 'خرمدشت', 'دانسفهان', 'رازمیان', 'سگزآباد', 'سیردان', 'شال', 'شریفیه', 'ضیاءآباد', 'قزوین',
      'کوهین', 'محمدیه', 'محمودآباد نمونه', 'معلم‌کلایه', 'نرجه'
    ],
    'قم': [
      'جعفریه', 'دستجرد', 'سلفچگان', 'قنوات', 'قم', 'کهک'
    ],
    'کردستان': [
      'آرمرده', 'بابارشانی', 'بانه', 'بلبان‌آباد', 'بوئین سفلی', 'بیجار', 'پیرتاج', 'توپ‌آغاج', 'چناره', 'دزج',
      'دلبران', 'دهگلان', 'دیواندره', 'زرینه', 'سروآباد', 'سریش‌آباد', 'سقز', 'سنندج', 'شویشه', 'صاحب',
      'قروه', 'کامیاران', 'کانی‌دینار', 'کانی‌سور', 'مریوان', 'موچش', 'یاسوکند', 'اورامان تخت'
    ],
    'کرمان': [
      'اختیارآباد', 'ارزوئیه', 'امین‌شهر', 'انار', 'اندوهجرد', 'باغین', 'بافت', 'بردسیر', 'بروات', 'بزنجان',
      'بم', 'بهرمان', 'پاریز', 'جبالبارز', 'جوپار', 'جوزم', 'جیرفت', 'چترود', 'خاتون‌آباد', 'خانوک',
      'خورسند', 'درب بهشت', 'دهج', 'رابر', 'راور', 'راین', 'رفسنجان', 'رودبار', 'ریحان‌شهر', 'زرند',
      'زنگی‌آباد', 'زیدآباد', 'سیرجان', 'شهداد', 'شهربابک', 'صفائیه', 'عنبرآباد', 'فاریاب', 'فهرج', 'قلعه‌گنج',
      'کاظم‌آباد', 'کرمان', 'کشکوئیه', 'کهنوج', 'کوهبنان', 'کیان‌شهر', 'گلباف', 'گلزار', 'لاله‌زار', 'ماهان',
      'محمدآباد', 'محی‌آباد', 'مردهک', 'مس سرچشمه', 'منوجان', 'نجف‌شهر', 'نرماشیر', 'نظام‌شهر', 'نگار', 'نودژ',
      'هجدک', 'یزدان‌شهر'
    ],
    'کرمانشاه': [
      'ازگله', 'اسلام‌آباد غرب', 'باینگان', 'بیستون', 'پاوه', 'تازه‌آباد', 'جوانرود', 'حمیل', 'رباط', 'روانسر',
      'سرپل ذهاب', 'سرمست', 'سطر', 'سنقر', 'سومار', 'شاهو', 'صحنه', 'قصر شیرین', 'کرمانشاه', 'کرند غرب',
      'کنگاور', 'کوزران', 'گهواره', 'گیلانغرب', 'میانراهان', 'نودشه', 'نوسود', 'هرسین', 'هلشی'
    ],
    'کهگیلویه و بویراحمد': [
      'باشت', 'پاتاوه', 'چرام', 'چیتاب', 'دهدشت', 'دوگنبدان', 'دیشموک', 'سرفاریاب', 'سوق', 'سی‌سخت',
      'قلعه‌رئیسی', 'گچساران', 'لنده', 'لیکک', 'مادوان', 'مارگون', 'یاسوج'
    ],
    'گلستان': [
      'آزادشهر', 'آق‌قلا', 'انبارآلوم', 'اینچه‌برون', 'بندر ترکمن', 'بندر گز', 'جلین', 'خان ببین', 'دلند', 'رامیان',
      'سرخنکلاته', 'سیمین‌شهر', 'علی‌آباد کتول', 'فاضل‌آباد', 'کردکوی', 'کلاله', 'گالیکش', 'گرگان', 'گمیش‌تپه', 'گنبد کاووس',
      'مراوه‌تپه', 'مینودشت', 'نگین‌شهر', 'نوده‌خاندوز', 'نوکنده', 'سنگدوین', 'مزرعه'
    ],
    'گیلان': [
      'آستارا', 'آستانه اشرفیه', 'احمدسرگوراب', 'اسالم', 'اطاقور', 'املش', 'بازارجمعه', 'بره‌سر', 'بندر انزلی', 'پره سر',
      'تالش', 'توتکابن', 'جیرنده', 'چابکسر', 'چاف و چمخاله', 'چوبر', 'حویق', 'خشکبیجار', 'خمام', 'دیلمان',
      'رانکوه', 'رحیم‌آباد', 'رستم‌آباد', 'رشت', 'رضوانشهر', 'رودبار', 'رودبنه', 'رودسر', 'سنگر', 'سیاهکل',
      'شفت', 'شلمان', 'صومعه‌سرا', 'فومن', 'کلاچای', 'کوچصفهان', 'کومله', 'کیاشهر', 'گوراب زرمیخ', 'لاهیجان',
      'لشت نشا', 'لنگرود', 'لوشان', 'لولمان', 'لوندویل', 'لیسار', 'ماسال', 'ماسوله', 'مرجقل', 'منجیل',
      'واجارگاه'
    ],
    'لرستان': [
      'ازنا', 'اشترینان', 'الشتر', 'الیگودرز', 'بروجرد', 'پلدختر', 'چالانچولان', 'چغلوندی', 'چقابل', 'خرم‌آباد',
      'درب گنبد', 'دورود', 'زاغه', 'سپیددشت', 'سراب‌دوره', 'شول‌آباد', 'فیروزآباد', 'کونانی', 'کوهدشت', 'گراب',
      'معمولان', 'مومن‌آباد', 'نورآباد', 'ویسیان', 'هفت‌چشمه'
    ],
    'مازندران': [
      'آلاشت', 'آمل', 'امیرکلا', 'ایزدشهر', 'بابل', 'بابلسر', 'بلده', 'بهشهر', 'بهنمیر', 'پل سفید',
      'تنکابن', 'جویبار', 'چالوس', 'چمستان', 'خرم‌آباد', 'خلیل‌شهر', 'خوش‌رودپی', 'دابودشت', 'رامسر', 'رستمکلا',
      'رویان', 'رینه', 'زرگرمحله', 'زیرآب', 'ساری', 'سرخرود', 'سلمان‌شهر', 'سورک', 'شیرگاه', 'شیرود',
      'عباس‌آباد', 'فریدونکنار', 'فریم', 'قائم‌شهر', 'کتالم و سادات‌شهر', 'کلارآباد', 'کلاردشت', 'کله‌بست', 'کوهی‌خیل', 'کیاسر',
      'کیاکلا', 'گتاب', 'گزنک', 'گلوگاه', 'محمودآباد', 'مرزن‌آباد', 'مرزیکلا', 'نشتارود', 'نکا', 'نور',
      'نوشهر', 'هادی‌شهر', 'ارطه', 'پایین‌هولار'
    ],
    'مرکزی': [
      'آستانه', 'آشتیان', 'اراک', 'تفرش', 'توره', 'جاورسیان', 'خشکرود', 'خمین', 'خنداب', 'داودآباد',
      'دلیجان', 'رازقان', 'زاویه', 'ساروق', 'ساوه', 'سنجان', 'شازند', 'شهباز', 'غرق‌آباد', 'فرمهین',
      'قورچی‌باشی', 'کارچان', 'کرهرود', 'کمیجان', 'مأمونیه', 'محلات', 'مهاجران', 'میلاجرد', 'نراق', 'نوبران',
      'نیمور', 'هندودر'
    ],
    'هرمزگان': [
      'ابوموسی', 'بستک', 'بندزرک', 'بندر جاسک', 'بندر خمیر', 'بندر عباس', 'بندر لنگه', 'بیکاه', 'پارسیان', 'تازیان پایین',
      'تخت', 'جناح', 'حاجی‌آباد', 'درگهان', 'دهبارز', 'رویدر', 'زیارتعلی', 'سردشت', 'سرگز', 'سندرک',
      'سوزا', 'سیریک', 'فارغان', 'فین', 'قشم', 'قلعه‌قاضی', 'کنگ', 'کوشکنار', 'کیش', 'گوهران',
      'لمزان', 'میناب', 'هرمز', 'هشت‌بندی'
    ],
    'همدان': [
      'آجین', 'ازندریان', 'اسدآباد', 'برزول', 'بهار', 'تویسرکان', 'جورقان', 'جوکار', 'دمق', 'رزن',
      'زنگنه', 'سامن', 'سرکان', 'شیرین‌سو', 'صالح‌آباد', 'فامنین', 'فرسفج', 'فیروزان', 'قروه درجزین', 'قهاوند',
      'کبودرآهنگ', 'گل‌تپه', 'گیان', 'لالجین', 'مریانج', 'ملایر', 'مهاجران', 'نهاوند', 'همدان'
    ],
    'یزد': [
      'ابرکوه', 'احمدآباد', 'اردکان', 'اشکذر', 'بافق', 'بفروئیه', 'بهاباد', 'تفت', 'حمیدیا', 'خضرآباد',
      'زارچ', 'شاهدیه', 'طبس', 'عقدا', 'مروست', 'مهردشت', 'مهریز', 'میبد', 'ندوشن', 'نیر',
      'هرات', 'یزد'
    ]
  };

  const collator = typeof Intl !== 'undefined' && typeof Intl.Collator === 'function'
    ? new Intl.Collator('fa-IR', { sensitivity: 'base' })
    : null;
  const faSort = (a, b) => (collator ? collator.compare(a, b) : String(a).localeCompare(String(b), 'fa'));

  function normalizeText(value) {
    return String(value || '')
      .replace(/ي/g, 'ی')
      .replace(/ك/g, 'ک')
      .replace(/ة/g, 'ه')
      .replace(/ۀ/g, 'ه')
      .replace(/أ|إ/g, 'ا')
      .replace(/\u200c/g, ' ')
      .replace(/[\u0640\u064b-\u065f]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function matchKey(value) {
    return normalizeText(value).replace(/آ/g, 'ا').replace(/\s+/g, '').toLowerCase();
  }

  const PROVINCE_LIST = Object.keys(RAW_PROVINCE_CITIES).sort(faSort);
  const PROVINCE_MAP = Object.create(null);
  const PROVINCE_BY_KEY = new Map();
  const CITY_KEY_BY_PROVINCE = new Map();
  const ALL_CITIES_SET = new Set();
  const CITY_TO_PROVINCES = new Map();

  for (const province of PROVINCE_LIST) {
    const dedup = [];
    const seen = new Set();
    for (const rawCity of RAW_PROVINCE_CITIES[province]) {
      const city = String(rawCity || '').trim();
      if (!city) continue;
      const k = matchKey(city);
      if (seen.has(k)) continue;
      seen.add(k);
      dedup.push(city);
    }
    dedup.sort(faSort);
    PROVINCE_MAP[province] = dedup;
    PROVINCE_BY_KEY.set(matchKey(province), province);
    const cityMap = new Map();
    for (const city of dedup) {
      const ck = matchKey(city);
      cityMap.set(ck, city);
      ALL_CITIES_SET.add(city);
      if (!CITY_TO_PROVINCES.has(ck)) CITY_TO_PROVINCES.set(ck, []);
      CITY_TO_PROVINCES.get(ck).push(province);
    }
    CITY_KEY_BY_PROVINCE.set(province, cityMap);
  }

  const ALL_CITIES = Array.from(ALL_CITIES_SET).sort(faSort);

  function getProvinces() {
    return PROVINCE_LIST.slice();
  }

  function matchProvince(raw) {
    const key = matchKey(raw);
    if (!key) return '';
    if (PROVINCE_BY_KEY.has(key)) return PROVINCE_BY_KEY.get(key);
    const stripped = key.replace(/^استان/, '');
    return PROVINCE_BY_KEY.get(stripped) || '';
  }

  function getCitiesByProvince(rawProvince) {
    const canonical = matchProvince(rawProvince);
    return canonical ? PROVINCE_MAP[canonical].slice() : [];
  }

  function matchCity(rawProvince, rawCity) {
    const canonicalProvince = matchProvince(rawProvince);
    if (!canonicalProvince) return '';
    const key = matchKey(rawCity);
    if (!key) return '';
    const map = CITY_KEY_BY_PROVINCE.get(canonicalProvince);
    if (!map) return '';
    if (map.has(key)) return map.get(key);
    const stripped = key.replace(/^شهر/, '');
    return map.get(stripped) || '';
  }

  function findProvinceByCity(rawCity) {
    const key = matchKey(rawCity);
    if (!key) return '';
    const hits = CITY_TO_PROVINCES.get(key) || CITY_TO_PROVINCES.get(key.replace(/^شهر/, '')) || [];
    return hits.length === 1 ? hits[0] : '';
  }

  function matchAnyCity(rawCity) {
    const key = matchKey(rawCity);
    if (!key) return '';
    const stripped = key.replace(/^شهر/, '');
    for (const city of ALL_CITIES) {
      const ck = matchKey(city);
      if (ck === key || ck === stripped) return city;
    }
    return '';
  }

  function validateProvinceCity(rawProvince, rawCity, { required = true } = {}) {
    const pStr = String(rawProvince || '').trim();
    const cStr = String(rawCity || '').trim();
    if (!required && !pStr && !cStr) {
      return { valid: true, province: '', city: '', error: '', field: '' };
    }
    let canonicalProvince = matchProvince(pStr);
    if (!canonicalProvince && !pStr && cStr) {
      canonicalProvince = findProvinceByCity(cStr);
    }
    if (!canonicalProvince) {
      return {
        valid: false,
        province: '',
        city: '',
        field: 'province',
        error: pStr ? 'استان انتخاب‌شده معتبر نیست؛ لطفاً از فهرست استان‌ها انتخاب کنید' : 'استان مقصد را انتخاب کنید'
      };
    }
    const canonicalCity = matchCity(canonicalProvince, cStr);
    if (!canonicalCity) {
      return {
        valid: false,
        province: canonicalProvince,
        city: '',
        field: 'city',
        error: cStr ? 'شهر انتخاب‌شده با استان مطابقت ندارد؛ لطفاً شهر را از فهرست انتخاب کنید' : 'شهر مقصد را انتخاب کنید'
      };
    }
    return { valid: true, province: canonicalProvince, city: canonicalCity, error: '', field: '' };
  }

  /* ---- Reusable Browser Searchable Cascading Combobox Component ----------- */
  function escapeHtmlLocal(value) {
    return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[ch]));
  }

  function createSearchableSelect(slot, {
    name,
    placeholder,
    searchPlaceholder,
    disabledText,
    allowEmpty = false,
    emptyLabel = 'همه شهرها',
    required = false,
    onChange
  }) {
    if (!slot) return null;
    slot.classList.add('cv-loc-anchor');
    slot.innerHTML = `<input type="hidden" name="${escapeHtmlLocal(name)}" value="" data-loc-value ${required ? 'data-loc-required="true"' : ''}>
      <button type="button" class="input cv-loc-trigger" data-loc-trigger aria-haspopup="listbox" aria-expanded="false">
        <span class="cv-loc-trigger-text is-placeholder" data-loc-label>${escapeHtmlLocal(placeholder)}</span>
        <svg class="cv-loc-chevron" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"></path></svg>
      </button>
      <small class="cv-loc-legacy-hint" data-loc-legacy hidden></small>`;

    const hiddenInput = slot.querySelector('[data-loc-value]');
    const trigger = slot.querySelector('[data-loc-trigger]');
    const labelEl = slot.querySelector('[data-loc-label]');
    const legacyEl = slot.querySelector('[data-loc-legacy]');

    let options = [];
    let selectedValue = '';
    let isDisabled = false;
    let popover = null;

    const close = () => {
      if (popover) {
        popover.remove();
        popover = null;
      }
      slot.classList.remove('is-open');
      trigger.setAttribute('aria-expanded', 'false');
      document.removeEventListener('pointerdown', onOutside, true);
      document.removeEventListener('keydown', onKeydown, true);
    };

    const onOutside = (event) => {
      if (!slot.contains(event.target)) close();
    };

    const onKeydown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        close();
        trigger.focus();
      }
    };

    const syncLabel = () => {
      if (selectedValue) {
        labelEl.textContent = selectedValue;
        labelEl.classList.remove('is-placeholder');
      } else if (isDisabled && disabledText) {
        labelEl.textContent = disabledText;
        labelEl.classList.add('is-placeholder');
      } else {
        labelEl.textContent = allowEmpty ? emptyLabel : placeholder;
        labelEl.classList.add('is-placeholder');
      }
      trigger.disabled = isDisabled;
      trigger.classList.toggle('is-disabled', isDisabled);
      hiddenInput.value = selectedValue;
    };

    const setLegacyHint = (rawValue) => {
      const cleaned = String(rawValue || '').trim();
      if (!cleaned) {
        legacyEl.hidden = true;
        legacyEl.textContent = '';
        return;
      }
      legacyEl.hidden = false;
      legacyEl.textContent = `مقدار قبلی «${cleaned}» در فهرست رسمی نیست؛ لطفاً از فهرست انتخاب کنید.`;
    };

    const selectOption = (value, { silent = false } = {}) => {
      const next = String(value || '');
      const changed = next !== selectedValue;
      selectedValue = next;
      setLegacyHint('');
      syncLabel();
      close();
      if (!silent) {
        hiddenInput.dispatchEvent(new Event('input', { bubbles: true }));
        hiddenInput.dispatchEvent(new Event('change', { bubbles: true }));
        if (changed) onChange?.(selectedValue);
      }
    };

    const open = () => {
      if (isDisabled) return;
      if (popover) { close(); return; }
      document.querySelectorAll('.cv-loc-anchor.is-open').forEach((other) => {
        if (other !== slot) other._cvLocClose?.();
      });

      popover = document.createElement('div');
      popover.className = 'cv-loc-popover';
      popover.setAttribute('role', 'listbox');
      popover.innerHTML = `<div class="cv-loc-search-wrap">
          <input type="search" class="cv-loc-search" placeholder="${escapeHtmlLocal(searchPlaceholder || 'جست‌وجو…')}" autocomplete="off" spellcheck="false" data-loc-search>
        </div>
        <div class="cv-loc-list" data-loc-list></div>`;

      const rect = trigger.getBoundingClientRect();
      const spaceBelow = window.innerHeight - rect.bottom;
      if (spaceBelow < 240 && rect.top > 260) {
        popover.classList.add('is-upward');
      }

      slot.appendChild(popover);
      slot.classList.add('is-open');
      trigger.setAttribute('aria-expanded', 'true');

      const searchInput = popover.querySelector('[data-loc-search]');
      const listEl = popover.querySelector('[data-loc-list]');
      let activeIndex = -1;

      const renderList = (query = '') => {
        const qNorm = normalizeText(query).replace(/آ/g, 'ا').toLowerCase();
        const filtered = options.filter((opt) => {
          if (!qNorm) return true;
          const target = normalizeText(opt).replace(/آ/g, 'ا').toLowerCase();
          return target.includes(qNorm);
        });
        const items = [];
        if (allowEmpty && !qNorm) {
          items.push({ value: '', label: emptyLabel, isAll: true });
        }
        filtered.forEach((opt) => items.push({ value: opt, label: opt, isAll: false }));

        if (!items.length) {
          listEl.innerHTML = '<div class="cv-loc-empty">موردی یافت نشد</div>';
          activeIndex = -1;
          return;
        }
        listEl.innerHTML = items.map((item, idx) => `<button type="button" class="cv-loc-option${item.value === selectedValue ? ' is-selected' : ''}" role="option" aria-selected="${item.value === selectedValue ? 'true' : 'false'}" data-loc-opt="${escapeHtmlLocal(item.value)}" data-loc-idx="${idx}">${escapeHtmlLocal(item.label)}</button>`).join('');
        activeIndex = items.findIndex((item) => item.value === selectedValue);
      };

      renderList('');

      searchInput.addEventListener('input', () => renderList(searchInput.value));
      searchInput.addEventListener('keydown', (event) => {
        const buttons = [...listEl.querySelectorAll('[data-loc-opt]')];
        if (!buttons.length) return;
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          activeIndex = Math.min(buttons.length - 1, activeIndex + 1);
          buttons.forEach((b, i) => b.classList.toggle('is-active', i === activeIndex));
          buttons[activeIndex]?.scrollIntoView({ block: 'nearest' });
        } else if (event.key === 'ArrowUp') {
          event.preventDefault();
          activeIndex = Math.max(0, activeIndex - 1);
          buttons.forEach((b, i) => b.classList.toggle('is-active', i === activeIndex));
          buttons[activeIndex]?.scrollIntoView({ block: 'nearest' });
        } else if (event.key === 'Enter') {
          event.preventDefault();
          const chosen = buttons[activeIndex >= 0 ? activeIndex : 0];
          if (chosen) selectOption(chosen.dataset.locOpt);
        }
      });

      listEl.addEventListener('click', (event) => {
        const btn = event.target.closest('[data-loc-opt]');
        if (!btn) return;
        selectOption(btn.dataset.locOpt);
        trigger.focus();
      });

      document.addEventListener('pointerdown', onOutside, true);
      document.addEventListener('keydown', onKeydown, true);
      requestAnimationFrame(() => searchInput.focus({ preventScroll: true }));
    };

    trigger.addEventListener('click', open);
    slot._cvLocClose = close;

    return {
      input: hiddenInput,
      trigger,
      setOptions(nextOptions) {
        options = Array.isArray(nextOptions) ? nextOptions.slice() : [];
      },
      setDisabled(flag) {
        isDisabled = Boolean(flag);
        if (isDisabled) close();
        syncLabel();
      },
      setValue(val, { silent = true } = {}) {
        selectedValue = String(val || '');
        syncLabel();
        if (!silent) {
          hiddenInput.dispatchEvent(new Event('input', { bubbles: true }));
          hiddenInput.dispatchEvent(new Event('change', { bubbles: true }));
        }
      },
      getValue() {
        return selectedValue;
      },
      setLegacyHint,
      close
    };
  }

  function mountLocationGroup(group) {
    if (!group || group.dataset.iranLocMounted === 'true') return group?._iranLocController || null;
    const provinceSlot = group.querySelector('[data-iran-province-slot]');
    const citySlot = group.querySelector('[data-iran-city-slot]');
    if (!provinceSlot || !citySlot) return null;

    const provinceName = provinceSlot.dataset.fieldName || 'province';
    const cityName = citySlot.dataset.fieldName || 'city';
    const required = group.dataset.required === 'true';
    const initialProvince = provinceSlot.dataset.initialValue || '';
    const initialCity = citySlot.dataset.initialValue || '';

    let cityCtrl = null;
    const provinceCtrl = createSearchableSelect(provinceSlot, {
      name: provinceName,
      placeholder: 'انتخاب استان',
      searchPlaceholder: 'جست‌وجوی استان…',
      required,
      onChange(newProvince) {
        if (!cityCtrl) return;
        const cities = getCitiesByProvince(newProvince);
        cityCtrl.setOptions(cities);
        cityCtrl.setValue('', { silent: false });
        cityCtrl.setLegacyHint('');
        cityCtrl.setDisabled(!newProvince);
      }
    });

    cityCtrl = createSearchableSelect(citySlot, {
      name: cityName,
      placeholder: 'انتخاب شهر',
      disabledText: 'ابتدا استان را انتخاب کنید',
      searchPlaceholder: 'جست‌وجوی شهر…',
      required
    });

    provinceCtrl.setOptions(getProvinces());
    provinceCtrl.setDisabled(false);

    const applyValues = ({ province = '', city = '' } = {}, { silent = true } = {}) => {
      const rawP = String(province || '').trim();
      const rawC = String(city || '').trim();
      let matchedP = matchProvince(rawP);
      if (!matchedP && !rawP && rawC) {
        matchedP = findProvinceByCity(rawC);
      }

      if (matchedP) {
        provinceCtrl.setValue(matchedP, { silent });
        provinceCtrl.setLegacyHint('');
        const cities = getCitiesByProvince(matchedP);
        cityCtrl.setOptions(cities);
        cityCtrl.setDisabled(false);
        const matchedC = matchCity(matchedP, rawC);
        if (matchedC) {
          cityCtrl.setValue(matchedC, { silent });
          cityCtrl.setLegacyHint('');
        } else {
          cityCtrl.setValue('', { silent });
          cityCtrl.setLegacyHint(rawC);
        }
      } else {
        provinceCtrl.setValue('', { silent });
        provinceCtrl.setLegacyHint(rawP);
        cityCtrl.setOptions([]);
        cityCtrl.setValue('', { silent });
        cityCtrl.setDisabled(true);
        cityCtrl.setLegacyHint(rawC);
      }
    };

    applyValues({ province: initialProvince, city: initialCity }, { silent: true });

    const controller = {
      province: provinceCtrl,
      city: cityCtrl,
      setValues: applyValues,
      getValues: () => ({ province: provinceCtrl.getValue(), city: cityCtrl.getValue() })
    };
    group.dataset.iranLocMounted = 'true';
    group._iranLocController = controller;
    return controller;
  }

  function mountCityFilter(slot) {
    if (!slot || slot.dataset.iranLocMounted === 'true') return slot?._iranCityCtrl || null;
    const fieldName = slot.dataset.fieldName || 'city';
    const initialValue = slot.dataset.initialValue || '';
    const ctrl = createSearchableSelect(slot, {
      name: fieldName,
      placeholder: 'همه شهرها',
      searchPlaceholder: 'جست‌وجوی شهر…',
      allowEmpty: true,
      emptyLabel: 'همه شهرها',
      required: false
    });
    ctrl.setOptions(ALL_CITIES);
    ctrl.setDisabled(false);
    const matched = matchAnyCity(initialValue);
    if (matched) ctrl.setValue(matched, { silent: true });
    else if (initialValue) ctrl.setLegacyHint(initialValue);
    slot.dataset.iranLocMounted = 'true';
    slot._iranCityCtrl = ctrl;
    return ctrl;
  }

  function mountAll(rootEl) {
    if (typeof document === 'undefined') return;
    const scope = rootEl || document;
    scope.querySelectorAll('[data-iran-location-group]').forEach((group) => mountLocationGroup(group));
    scope.querySelectorAll('[data-iran-city-filter]').forEach((slot) => mountCityFilter(slot));
  }

  function setValues(scopeEl, values) {
    if (!scopeEl) return;
    const group = scopeEl.matches?.('[data-iran-location-group]')
      ? scopeEl
      : scopeEl.querySelector?.('[data-iran-location-group]');
    if (!group) return;
    const ctrl = mountLocationGroup(group);
    ctrl?.setValues(values, { silent: true });
  }

  return {
    PROVINCES: PROVINCE_LIST,
    PROVINCE_CITIES: PROVINCE_MAP,
    ALL_CITIES,
    normalizeText,
    getProvinces,
    getCitiesByProvince,
    matchProvince,
    matchCity,
    matchAnyCity,
    findProvinceByCity,
    validateProvinceCity,
    mountLocationGroup,
    mountCityFilter,
    mountAll,
    setValues
  };
}));
