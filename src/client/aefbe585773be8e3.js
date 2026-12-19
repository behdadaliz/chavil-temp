/* Chavill JS chunk: tracking, payment result and final bootstrap. */
async function tracking() {
  const query = new URLSearchParams(location.search);
  const id = query.get('id');
  const payload = id ? await api('/orders/' + id + '/invoice').catch((error) => ({ error: error.message })) : { error: 'شناسه سفارش پیدا نشد' };
  const order = payload.invoice;
  if (!order) {
    $('#tracking').innerHTML = `<div class="card"><h1>رهگیری سفارش</h1><p>${escapeHtml(payload.error || 'سفارش پیدا نشد')}</p><a class="btn" href="/user-panel#orders">بازگشت به سفارش‌ها</a></div>`;
    return;
  }
  const steps = ['pending', 'paid', 'processing', 'shipped', 'delivered'];
  const currentIndex = Math.max(0, steps.indexOf(order.status));
  const timeline = order.timeline?.length ? order.timeline : [{ status: order.status, note: order.statusLabel || orderStatusLabel(order.status), at: order.updatedAt || order.createdAt }];
  const trackingCode = String(order.trackingCode || '');
  $('#tracking').innerHTML = `<div class="tracking-hero"><span>وضعیت سفارش</span><h1>${escapeHtml(order.orderNumber)}</h1><p>آخرین وضعیت: <b>${escapeHtml(orderStatusLabel(order.status, order.statusLabel))}</b></p></div><div class="tracking-grid"><article class="card"><h2>مسیر سفارش</h2><div class="tracking-steps">${steps.map((step, index) => `<span class="${index <= currentIndex ? 'done' : ''}">${escapeHtml(orderStatusLabel(step))}</span>`).join('')}</div></article><article class="card tracking-shipping-card"><h2>اطلاعات ارسال</h2><div class="tracking-code-box"><span>کد رهگیری مرسوله</span><div><b dir="ltr">${escapeHtml(trackingCode || 'هنوز ثبت نشده')}</b>${trackingCode ? `<button class="btn ghost" type="button" data-copy-tracking="${escapeHtml(trackingCode)}">کپی کد</button>` : ''}</div></div>${order.trackingUrl ? `<a class="btn tracking-provider-link" href="${safeHref(order.trackingUrl)}" target="_blank" rel="noopener noreferrer">رهگیری در سایت شرکت ارسال</a>` : ''}<dl class="tracking-address"><div><dt>گیرنده</dt><dd>${escapeHtml(order.addressSnapshot?.receiverName || order.address?.receiverName || '—')}</dd></div><div><dt>نشانی</dt><dd>${escapeHtml(`${order.addressSnapshot?.city || order.address?.city || ''}، ${order.addressSnapshot?.line || order.address?.line || ''}`)}</dd></div></dl></article></div><section class="card"><h2>تاریخچه وضعیت</h2><div class="scroll-box">${timeline.map((item) => `<p><b>${escapeHtml(orderStatusLabel(item.status, item.statusLabel))}</b> · ${escapeHtml(item.note || 'به‌روزرسانی سفارش')} <small>${faDate(item.at || item.createdAt || Date.now())}</small></p>`).join('')}</div></section><section class="card"><h2>اقلام سفارش</h2><div class="scroll-box"><table class="table"><tbody>${order.items.map((item) => `<tr><td>${escapeHtml(item.title)}</td><td>${Number(item.quantity || 0).toLocaleString('fa-IR')}</td><td>${fmtHtml(item.price * item.quantity)}</td></tr>`).join('')}</tbody></table></div><h2>جمع کل: ${fmtHtml(order.finalAmount)}</h2></section>`;
  $('[data-copy-tracking]')?.addEventListener('click', async (event) => {
    const value = event.currentTarget.dataset.copyTracking;
    try {
      await navigator.clipboard.writeText(value);
      toast('کد رهگیری کپی شد');
    } catch {
      const input = document.createElement('input');
      input.value = value;
      document.body.appendChild(input);
      input.select();
      document.execCommand('copy');
      input.remove();
      toast('کد رهگیری کپی شد');
    }
  });
}

async function trackingPremium() {
  const id = new URLSearchParams(location.search).get('id');
  const payload = id ? await api('/orders/' + encodeURIComponent(id) + '/invoice').catch((error) => ({ error: error.message })) : { error: 'شناسه سفارش پیدا نشد' };
  const order = payload.invoice;
  if (!order) {
    $('#tracking').innerHTML = `<div class="tracking-empty"><span>پیگیری سفارش</span><h1>سفارش در دسترس نیست</h1><p>${escapeHtml(payload.error || 'سفارش پیدا نشد')}</p><a class="btn" href="/user-panel#orders">بازگشت به سفارش‌ها</a></div>`;
    return;
  }
  const steps = orderProgressStages();
  const exceptional = ['canceled', 'refunded', 'custom'].includes(order.status);
  const currentIndex = Math.max(0, steps.findIndex(([status]) => status === order.status));
  const progress = exceptional ? 100 : Math.round(((currentIndex + 1) / steps.length) * 100);
  const address = order.addressSnapshot || order.address || {};
  const timeline = (order.timeline?.length ? order.timeline : [{ status: order.status, note: order.statusLabel || orderStatusLabel(order.status), createdAt: order.updatedAt || order.createdAt }]).slice().reverse();
  const courierLink = order.trackingUrl ? safeHref(order.trackingUrl, '') : '';
  $('#tracking').innerHTML = `<article class="tracking-premium"><header class="tracking-premium-hero"><div><span>سفارش ${escapeHtml(order.orderNumber || '')}</span><h1>${escapeHtml(orderStatusLabel(order.status, order.statusLabel))}</h1><p>${exceptional ? 'آخرین وضعیت ثبت‌شده سفارش را در جزئیات پایین می‌بینید.' : steps[currentIndex]?.[2]}</p></div><div class="tracking-progress-ring" style="--progress:${progress}"><b>${progress.toLocaleString('fa-IR')}٪</b><small>پیشرفت</small></div></header><section class="tracking-main-card"><div class="tracking-stepper ${exceptional ? 'is-exceptional' : ''}">${exceptional ? `<div class="tracking-exception"><b>${escapeHtml(orderStatusLabel(order.status, order.statusLabel))}</b><p>${escapeHtml(timeline[0]?.note || 'وضعیت سفارش به‌روزرسانی شده است.')}</p></div>` : steps.map(([status, title, description], index) => `<article class="${index <= currentIndex ? 'done' : ''} ${index === currentIndex ? 'current' : ''}"><i>${index < currentIndex ? '✓' : (index + 1).toLocaleString('fa-IR')}</i><div><b>${title}</b><small>${description}</small></div></article>`).join('')}</div></section><div class="tracking-info-grid"><section class="card"><span class="panel-eyebrow">ارسال و گیرنده</span><h2>${escapeHtml(address.receiverName || 'گیرنده سفارش')}</h2><p>${escapeHtml(address.mobile || '')}</p><p>${escapeHtml([address.province, address.city, address.line].filter(Boolean).join('، '))}</p><div class="tracking-code"><span>کد رهگیری</span><b dir="ltr">${escapeHtml(order.trackingCode || 'در انتظار ثبت')}</b></div>${courierLink ? `<a class="btn" href="${courierLink}" target="_blank" rel="noopener noreferrer">رهگیری در شرکت ارسال</a>` : ''}</section><section class="card"><span class="panel-eyebrow">خلاصه پرداخت</span><h2>${fmtHtml(order.finalAmount)}</h2><p>پرداخت: <b>${order.paymentStatus === 'success' ? 'تأیید شده' : paymentStatusLabel(order.paymentStatus)}</b></p>${Number(order.boxTotal) > 0 ? `<p>هزینه باکس: <b>${fmtHtml(order.boxTotal)}</b></p>` : ''}<p>روش ارسال: <b>${escapeHtml(order.shippingMethodTitle || 'در انتظار تعیین')}</b></p><div class="row"><a class="btn ghost" href="/invoice?id=${encodeURIComponent(order._id)}">مشاهده فاکتور</a><a class="btn ghost" href="/contact">پشتیبانی سفارش</a></div></section></div><section class="card tracking-timeline-card"><div class="panel-section-intro"><div><span class="panel-eyebrow">رویدادهای سفارش</span><h2>آخرین تغییرات</h2></div><small class="muted">زمان‌ها براساس ثبت فروشگاه هستند</small></div><div class="tracking-timeline">${timeline.map((item) => `<article><i></i><div><b>${escapeHtml(orderStatusLabel(item.status, item.statusLabel))}</b><p>${escapeHtml(item.note || 'وضعیت سفارش به‌روزرسانی شد')}</p><time>${faDate(item.at || item.createdAt || Date.now(), true)}</time></div></article>`).join('')}</div></section><section class="card tracking-items-card"><div class="panel-section-intro"><div><span class="panel-eyebrow">اقلام سفارش</span><h2>${Number(order.items?.length || 0).toLocaleString('fa-IR')} محصول</h2></div></div><div class="tracking-items">${(order.items || []).map((item) => `<article><img src="${safeHref(item.thumbnail || '/img-placeholder.svg', '/img-placeholder.svg')}" alt="${escapeHtml(item.title || 'محصول')}"><div><b>${escapeHtml(item.title || 'محصول')}</b>${item.variantSku ? `<small dir="ltr">${escapeHtml(item.variantSku)}</small>` : ''}${item.boxName || item.boxImageUrl ? `<div class="order-item-box-chip">${item.boxImageUrl ? `<img src="${safeHref(item.boxImageUrl, '/img-placeholder.svg')}" alt="${escapeHtml(item.boxName || 'باکس')}">` : ''}<span>باکس: <b>${escapeHtml(item.boxName || 'اختصاصی')}</b>${Number(item.boxTotalPrice) > 0 ? ` · ${fmtHtml(item.boxTotalPrice)}` : ''}</span></div>` : ''}</div><strong>${fmtHtml(Number(item.price || 0) * Number(item.quantity || 1))}</strong></article>`).join('')}</div></section></article>`;
  if (order.status === 'pending' && order.paymentStatus === 'pending') {
    const actions = $('#tracking .tracking-info-grid .card:nth-child(2) .row');
    actions?.insertAdjacentHTML('beforeend', '<button class="btn ghost" type="button" data-cancel-pending-order>لغو سفارش پرداخت‌نشده</button>');
    $('#tracking [data-cancel-pending-order]')?.addEventListener('click', async () => {
      // prettyConfirm is a shared primitive now, so the native-confirm fallback
      // this needed while it lived in the admin chunk is gone.
      const approved = await prettyConfirm('لغو سفارش', 'سفارش پرداخت‌نشده لغو و موجودی آن آزاد شود؟', 'لغو سفارش');
      if (!approved) return;
      const result = await api(`/orders/${order._id}/cancel`, { method: 'POST' }).catch((error) => ({ error: error.message }));
      toast(result.error || result.message);
      if (!result.error) trackingPremium();
    });
    $('#tracking a[href^="/invoice"]')?.remove();
  }
}

/** A wallet top-up is not an order, so it does not trigger the push offer. */
function isWalletFlowQuery(query) {
  return query.get('flow') === 'wallet';
}

async function payResultPremium() {
  const query = new URLSearchParams(location.search);
  const status = query.get('status');
  const paymentId = query.get('payment') || '';
  const reference = escapeHtml(query.get('ref') || '');
  const states = {
    success: ['تراکنش موفق', 'سفارش شما ثبت شد و آماده‌سازی آن شروع می‌شود.', 'success'],
    pending: ['در حال بررسی پرداخت', 'پرداخت شما در حال بررسی است. چند دقیقه دیگر وضعیت سفارش را ببینید و دوباره پرداخت نکنید.', 'pending'],
    cancelled: ['پرداخت لغو شد', 'این پرداخت انجام نشد. می‌توانید دوباره از سبد خرید اقدام کنید.', 'cancelled'],
    failed: ['پرداخت تأیید نشد', 'پرداخت شما تأیید نشد. اگر مبلغی کسر شده باشد طبق روال بانکی بازمی‌گردد.', 'failed']
  };
  const [title, message, tone] = states[status] || states.failed;
  // A customer who has just paid has an obvious reason to want to hear what
  // happens to the order, which makes this the moment worth asking. The offer
  // is explained in words first and respects an earlier "no" for a day and a
  // half; it never fires on a plain page load.
  if (tone === 'success' && !isWalletFlowQuery(query)) setTimeout(() => offerPushNotifications?.(), 1500);
  // Which context the customer came from is decided by the server and passed
  // through; it only chooses the label and the link, never any money state.
  const isWalletFlow = isWalletFlowQuery(query);
  const backHref = isWalletFlow ? '/user-panel#wallet' : '/user-panel#orders';
  const backLabel = isWalletFlow ? 'بازگشت به کیف پول' : 'مشاهده سفارش‌ها';
  $('#result').innerHTML = `<article class="payment-result-card ${tone}"><span class="payment-result-icon">${tone === 'success' ? '✓' : tone === 'pending' ? '…' : '!'}</span><h1>${title}</h1><p data-payment-result-message>${message}</p>${reference ? `<div class="tracking-code"><span>شماره مرجع</span><b dir="ltr">${reference}</b></div>` : ''}<div class="row"><a class="btn" href="${backHref}">${backLabel}</a><a class="btn ghost" href="/contact">پشتیبانی پرداخت</a></div></article>`;
  // The page still asks the gateway once, by itself, when a payment is left
  // pending -- that check is what turns a hung payment into a finished one and
  // it is not something the customer should have to trigger.
  //
  // The "بررسی دوباره پرداخت" button that used to sit beside it is gone: it put
  // the shop's own reconciliation step in front of someone who just wants to
  // know whether they paid, and retrying a payment belongs on the order itself,
  // where «پرداخت مجدد» already lives.
  if (tone !== 'pending' || !/^[a-f\d]{24}$/i.test(paymentId)) return;
  let reconcileInFlight = false;
  const reconcile = async () => {
    if (reconcileInFlight) return;
    reconcileInFlight = true;
    try {
      const result = await api(`/payments/${paymentId}/reconcile`, { method: 'POST' });
      if (result.status === 'success') {
        // Land where the thing that was paid for lives, same as the callback.
        location.replace(`/user-panel?payment=${encodeURIComponent(paymentId)}${isWalletFlow ? '#wallet' : '#orders'}`);
        return;
      }
      const line = $('[data-payment-result-message]');
      if (line) line.textContent = result.message;
    } catch {
      // The status shown on the page is already correct; a failed background
      // check is not something to interrupt the customer about.
    } finally {
      reconcileInFlight = false;
    }
  };
  setTimeout(reconcile, 900);
}

window.addEventListener('hashchange', () => {
  const page = location.pathname.replace(/\.html$/, '').replace(/\/$/, '') || '/';
  if (page.endsWith('user-panel')) {
    const container = document.querySelector('#panel');
    if (container?.dataset.loaded === 'true') activatePanelSection(location.hash || '#dashboard');
    else panel();
  }
  if (page === ADMIN_PANEL_PATH) {
    renderAdminSection();
  }
});

init().catch((error) => {
  document.body.classList.add('is-ready');
  if (document.querySelector('.toast')) toast(error?.message || 'بارگذاری صفحه کامل نشد؛ دوباره تلاش کنید.');
});
