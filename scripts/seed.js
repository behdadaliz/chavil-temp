const bcrypt = require('bcryptjs');
const slugify = require('slugify');
const { connectDatabase } = require('../src/config/database');
const { User, Wallet, Category, Product, DiscountCode, Brand, ShippingMethod, StoreSetting, HomepageBanner, FAQItem, ContentPage } = require('../src/models');
const { cleanEnvSecret } = require('../src/services/adminBootstrap');

async function seed() {
  await connectDatabase();
  const adminUsername = (process.env.SEED_ADMIN_USERNAME || 'admin').trim().toLowerCase();
  const adminPassword = cleanEnvSecret(process.env.SEED_ADMIN_PASSWORD);
  if (!adminPassword) {
    throw new Error('SEED_ADMIN_PASSWORD is required. Set it before running npm run seed.');
  }
  if (adminPassword.length < 14) {
    throw new Error('SEED_ADMIN_PASSWORD must be at least 14 characters.');
  }

  const admin = await User.findOneAndUpdate(
    { username: adminUsername },
    {
      $set: {
        fullName: process.env.SEED_ADMIN_FULL_NAME || 'مدیر چویل',
        username: adminUsername,
        email: process.env.SEED_ADMIN_EMAIL || `${adminUsername}@chavill.local`,
        mobile: process.env.SEED_ADMIN_MOBILE || '09120000000',
        passwordHash: await bcrypt.hash(adminPassword, 12),
        role: 'admin',
        status: 'active',
        activeSessions: []
      },
      $unset: {
        deletedAt: 1
      },
      $setOnInsert: {
        referralCode: 'ADMIN'
      }
    },
    { upsert: true, returnDocument: 'after', runValidators: true }
  );
  await Wallet.findOneAndUpdate({ user: admin._id }, { user: admin._id }, { upsert: true });
  const brand = await Brand.findOneAndUpdate({ slug: 'chavill' }, { title: 'چویل', slug: 'chavill', visible: true, description: 'برند اختصاصی فروشگاه چویل' }, { upsert: true, returnDocument: 'after' });
  const category = await Category.findOneAndUpdate({ slug: 'popular' }, { title: 'محصولات محبوب', slug: 'popular', visible: true, order: 1 }, { upsert: true, returnDocument: 'after' });
  await ShippingMethod.findOneAndUpdate({ title: 'ارسال استاندارد' }, { title: 'ارسال استاندارد', cost: 79000, freeShippingMinimum: 1500000, estimatedDays: '۲ تا ۴ روز کاری', active: true, order: 1 }, { upsert: true });
  await StoreSetting.findOneAndUpdate({ key: 'maintenanceMode' }, { key: 'maintenanceMode', value: false, public: true }, { upsert: true });
  await HomepageBanner.findOneAndUpdate({ title: 'فروش ویژه چویل' }, { title: 'فروش ویژه چویل', subtitle: 'پیشنهادهای محدود برای خریدی هوشمندانه', link: '/products.html?flash=true', active: true, order: 1 }, { upsert: true });
  await FAQItem.findOneAndUpdate({ question: 'چطور سفارش را پیگیری کنم؟' }, { category: 'سفارش', question: 'چطور سفارش را پیگیری کنم؟', answer: 'پس از پرداخت، کد پیگیری و وضعیت سفارش در پنل کاربری نمایش داده می‌شود.', active: true, order: 1 }, { upsert: true });
  await FAQItem.findOneAndUpdate({ question: 'شرایط مرجوعی چیست؟' }, { category: 'مرجوعی', question: 'شرایط مرجوعی چیست؟', answer: 'برای سفارش‌های ارسال‌شده یا تحویل‌شده می‌توانید درخواست مرجوعی ثبت کنید.', active: true, order: 2 }, { upsert: true });
  await ContentPage.findOneAndUpdate({ key: 'return-policy' }, { key: 'return-policy', title: 'شرایط مرجوعی', slug: 'return-policy', body: 'در چویل درخواست مرجوعی پس از بررسی وضعیت سفارش و کالا رسیدگی می‌شود.', status: 'published' }, { upsert: true });
  await ContentPage.findOneAndUpdate({ key: 'shipping-guide' }, { key: 'shipping-guide', title: 'راهنمای ارسال', slug: 'shipping-guide', body: 'روش‌های ارسال، هزینه و زمان تقریبی در مرحله تسویه حساب نمایش داده می‌شود.', status: 'published' }, { upsert: true });

  const products = ['عطر بهاری چویل', 'کیف دست‌دوز مینیمال', 'ماگ سرامیکی سفید', 'دفتر برنامه‌ریزی روزانه', 'شال نرم پاییزی', 'چراغ مطالعه کوچک'];
  let index = 1;
  for (const title of products) {
    const slug = slugify(title, { lower: true, strict: true, locale: 'fa' });
    await Product.findOneAndUpdate(
      { slug },
      {
        title, slug, sku: `CHV-${String(index).padStart(4, '0')}`, productCode: `P-${String(index).padStart(5, '0')}`,
        shortDescription: 'انتخابی شیک و باکیفیت برای زندگی روزمره',
        description: 'این محصول با دقت انتخاب شده تا تجربه خریدی مطمئن و دلنشین برای شما بسازد.',
        price: 450000, discountPrice: title.includes('چویل') ? 390000 : undefined, stock: 12,
        category: category._id, brand: brand._id, brandName: 'چویل', featured: true, status: 'active', thumbnail: '/img-placeholder.svg',
        specifications: [{ key: 'ضمانت', value: 'ضمانت کیفیت چویل' }, { key: 'ارسال', value: 'ارسال سریع' }],
        variants: [{ sku: `CHV-${String(index).padStart(4, '0')}-A`, title: 'مدل استاندارد', color: 'سفید', stock: 6, price: 450000 }],
        tags: ['پیشنهادی', 'چویل'], ratingAverage: 4.6, ratingCount: 12, soldCount: 8,
        flashSale: title.includes('چویل') ? { active: true, price: 350000 } : { active: false }
      },
      { upsert: true }
    );
    index += 1;
  }
  await DiscountCode.findOneAndUpdate({ code: 'CHAVILL10' }, { code: 'CHAVILL10', type: 'percentage', amount: 10, active: true, minOrderAmount: 300000, usageLimit: 100, perUserUsageLimit: 1 }, { upsert: true });
  console.log('داده‌های اولیه چویل ساخته شد');
  process.exit(0);
}
seed().catch((error) => { console.error(error); process.exit(1); });
