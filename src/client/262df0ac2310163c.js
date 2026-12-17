/* Chavill JS chunk: support ticket persistence and public chat. */
window.supportChatLoading = window.supportChatLoading || false;
window.supportReplySending = window.supportReplySending || false;

const SUPPORT_TICKET_ID_KEY = 'supportTicketId';
const SUPPORT_TICKET_TOKEN_KEY = 'supportTicketToken';

function setSupportStartVisible(visible) {
  const start = $('#supportStart');
  const form = $('#contactForm');
  if (start) start.hidden = !visible;
  if (form) form.hidden = !visible;
}

function rememberSupportTicket(ticket, ticketToken = '') {
  if (ticket?._id) localStorage.setItem(SUPPORT_TICKET_ID_KEY, String(ticket._id));
  if (ticketToken) localStorage.setItem(SUPPORT_TICKET_TOKEN_KEY, ticketToken);
}

function forgetSupportTicket() {
  localStorage.removeItem(SUPPORT_TICKET_ID_KEY);
  localStorage.removeItem(SUPPORT_TICKET_TOKEN_KEY);
}

function attachmentLinks(attachments = []) {
  return attachments.map((file) => {
    const url = safeHref(file.url);
    const isPrivate = url.startsWith('/api/attachments/');
    const name = escapeHtml(file.name || 'فایل پیوست');
    const meta = file.size ? `<small>${formatAttachmentSize(file.size)}</small>` : '';
    if (!isPrivate) return `<a class="chat-attachment" href="${url}" target="_blank" rel="noopener noreferrer"><span>📎 ${name}</span>${meta}</a>`;
    return `<button class="chat-attachment" type="button" data-private-attachment="${url}" data-attachment-name="${name}" data-attachment-type="${escapeHtml(file.type || '')}"><span>📎 ${name}</span>${meta}</button>`;
  }).join('');
}

function formatAttachmentSize(value) {
  const bytes = Number(value || 0);
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes.toLocaleString('fa-IR')} بایت`;
  if (bytes < 1024 * 1024) return `${Math.ceil(bytes / 1024).toLocaleString('fa-IR')} کیلوبایت`;
  return `${(bytes / (1024 * 1024)).toLocaleString('fa-IR', { maximumFractionDigits: 1 })} مگابایت`;
}

let activeAttachmentPreview = null;

function closeAttachmentPreview() {
  if (!activeAttachmentPreview) return;
  activeAttachmentPreview.cleanup();
  activeAttachmentPreview = null;
}

async function openAttachmentPreview(link) {
  closeAttachmentPreview();
  const modal = document.createElement('div');
  modal.className = 'cv-modal attachment-preview-backdrop';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-label', `نمایش فایل ${link.dataset.attachmentName || ''}`);
  modal.innerHTML = `<section class="cv-modal-panel attachment-preview-modal">
    <header><div><span>فایل پیوست</span><h3>${escapeHtml(link.dataset.attachmentName || 'فایل پیوست')}</h3></div><button class="cv-modal-close cv-modal-close--inline" type="button" data-attachment-preview-close aria-label="بستن پیش‌نمایش">×</button></header>
    <div class="attachment-preview-content" data-attachment-preview-content aria-live="polite"><div class="attachment-preview-loading" role="status">در حال آماده‌سازی پیش‌نمایش…</div></div>
    <footer><a class="btn ghost" data-attachment-download hidden>دانلود فایل</a><button class="btn" type="button" data-attachment-preview-close>بستن</button></footer>
  </section>`;
  document.body.appendChild(modal);
  const previousFocus = document.activeElement;
  const controller = new AbortController();
  let blobUrl = '';
  const cleanup = () => {
    controller.abort();
    if (blobUrl) URL.revokeObjectURL(blobUrl);
    modal.remove();
    if (previousFocus instanceof HTMLElement && document.body.contains(previousFocus)) previousFocus.focus();
  };
  activeAttachmentPreview = { cleanup };
  const close = () => closeAttachmentPreview();
  modal.querySelectorAll('[data-attachment-preview-close]').forEach((button) => button.addEventListener('click', close));
  modal.addEventListener('click', (event) => { if (event.target === modal) close(); });
  const onKeydown = (event) => {
    if (event.key === 'Escape') {
      document.removeEventListener('keydown', onKeydown);
      close();
    }
  };
  document.addEventListener('keydown', onKeydown);
  const originalCleanup = activeAttachmentPreview.cleanup;
  activeAttachmentPreview.cleanup = () => {
    document.removeEventListener('keydown', onKeydown);
    originalCleanup();
  };
  modal.querySelector('[data-attachment-preview-close]')?.focus();

  try {
    const token = localStorage.getItem(SUPPORT_TICKET_TOKEN_KEY) || '';
    const response = await fetch(link.dataset.privateAttachment, { credentials: 'include', cache: 'no-store', signal: controller.signal, headers: token ? { 'X-Ticket-Token': token } : {} });
    if (!response.ok) throw new Error('دسترسی به فایل مجاز نیست یا فایل پیدا نشد');
    const blob = await response.blob();
    if (!modal.isConnected) return;
    const contentType = String(blob.type || response.headers.get('content-type') || link.dataset.attachmentType || '').split(';')[0].toLowerCase();
    blobUrl = URL.createObjectURL(blob);
    const content = modal.querySelector('[data-attachment-preview-content]');
    if (!content) return;
    if (contentType.startsWith('image/')) {
      content.innerHTML = `<img src="${blobUrl}" alt="${escapeHtml(link.dataset.attachmentName || 'فایل پیوست')}">`;
    } else if (contentType === 'application/pdf') {
      content.innerHTML = `<iframe src="${blobUrl}" title="پیش‌نمایش ${escapeHtml(link.dataset.attachmentName || 'فایل PDF')}"></iframe>`;
    } else if (contentType === 'text/plain') {
      const pre = document.createElement('pre');
      pre.textContent = await blob.text();
      content.replaceChildren(pre);
    } else {
      content.innerHTML = '<div class="attachment-preview-empty">پیش‌نمایش این نوع فایل در مرورگر ممکن نیست؛ در صورت نیاز آن را دانلود کنید.</div>';
    }
    const download = modal.querySelector('[data-attachment-download]');
    download.href = blobUrl;
    download.download = link.dataset.attachmentName || 'attachment';
    download.hidden = false;
  } catch (error) {
    if (error.name === 'AbortError') return;
    const content = modal.querySelector('[data-attachment-preview-content]');
    if (content) content.innerHTML = `<div class="attachment-preview-error">${escapeHtml(error.message)}</div>`;
  }
}

document.addEventListener('click', async (event) => {
  const link = event.target.closest('[data-private-attachment]');
  if (!link) return;
  event.preventDefault();
  openAttachmentPreview(link);
});

/** One chat bubble. The single place a support message becomes markup. */
function supportMessageArticle(item) {
  return `<article class="chat-message ${item.role === 'admin' ? 'from-admin' : 'from-user'}"><small>${item.role === 'admin' ? (item.name || 'پشتیبان چویل') : (item.name || 'شما')}</small><p>${item.message || ''}</p>${attachmentLinks(item.attachments)}<time>${faDate(item.createdAt || Date.now(), true)}</time></article>`;
}

/** The ticket's opening message followed by its replies, in order. */
function supportMessagesOf(ticket) {
  return [
    { role: 'guest', name: escapeHtml(ticket.guestName || 'شما'), message: multilineText(ticket.message), attachments: ticket.attachments, createdAt: ticket.createdAt },
    ...(ticket.replies || []).map((reply) => ({ role: reply.role || (reply.by?.role === 'admin' ? 'admin' : 'guest'), name: escapeHtml(reply.by?.fullName || ''), message: multilineText(reply.message), attachments: reply.attachments, createdAt: reply.createdAt }))
  ];
}

/** Within a hundred pixels of the end counts as "reading the latest". */
function isScrolledToEnd(element) {
  return element.scrollHeight - element.scrollTop - element.clientHeight < 100;
}

/**
 * Fold a fresh copy of the ticket into the chat that is already on screen.
 *
 * Replies only ever get appended, so the messages already rendered are still
 * correct and are left alone. Rebuilding the section on every incoming message
 * -- which is what used to happen -- threw away the reply form with whatever
 * the customer had typed in it, dropped their scroll position and made the
 * whole thread flash.
 *
 * Returns false when there is no matching chat to update, so the caller can
 * fall back to a full render.
 */
function appendSupportMessages(ticket) {
  const section = document.querySelector('.customer-support-chat');
  const body = section?.querySelector('.support-chat-body');
  if (!section || !body) return false;
  if (String(section.dataset.ticketId || '') !== String(ticket._id || '')) return false;

  const messages = supportMessagesOf(ticket);
  const rendered = Number(body.dataset.messageCount || 0);
  const fresh = messages.slice(rendered);

  if (fresh.length) {
    // Decide before the DOM grows, or the measurement is always "not at the end".
    const wasAtEnd = isScrolledToEnd(body);
    body.insertAdjacentHTML('beforeend', fresh.map(supportMessageArticle).join(''));
    body.dataset.messageCount = String(messages.length);
    // Someone who scrolled up to read history is left where they are.
    if (wasAtEnd) body.scrollTo({ top: body.scrollHeight, behavior: 'smooth' });
  }

  // The status badge can change without a new message (a ticket being closed).
  const badge = section.querySelector('.ticket-status');
  const status = ticket.status || 'open';
  if (badge && badge.dataset.status !== status) {
    badge.dataset.status = status;
    badge.className = `ticket-status ticket-status-${status}`;
    badge.textContent = supportTicketStatusLabel(status);
  }
  return true;
}

function renderSupportChat(ticket) {
  const chat = $('#supportChat');
  if (!chat) return;
  if (ticket.status === 'closed') {
    disconnectTicketRealtime();
    forgetSupportTicket();
    chat.innerHTML = '';
    setSupportStartVisible(true);
    hydrateContactForm();
    return;
  }
  rememberSupportTicket(ticket);
  setSupportStartVisible(false);
  const realtimeTicketId = String(ticket._id || '');
  ticket = { ...ticket, _id: escapeHtml(ticket._id), subject: escapeHtml(ticket.subject) };
  const messages = supportMessagesOf(ticket);
  chat.innerHTML = `
    <section class="support-chat card customer-support-chat" data-ticket-id="${realtimeTicketId}">
      <header class="support-chat-header">
        <div>
          <div class="support-chat-heading"><span class="support-orb"></span><b>${ticket.subject}</b></div>
          <p class="muted">شروع گفت‌وگو: ${faDate(ticket.createdAt, true)}</p>
        </div>
        <div class="support-header-actions">
          <span class="ticket-status ticket-status-${escapeHtml(ticket.status || 'open')}" data-status="${escapeHtml(ticket.status || 'open')}">${supportTicketStatusLabel(ticket.status)}</span>
          <button class="btn ghost" type="button" data-support-close>بستن و حذف تیکت</button>
        </div>
      </header>
      <div class="support-chat-body" data-message-count="${messages.length}">
        ${messages.map(supportMessageArticle).join('')}
      </div>
      <form class="support-reply-form" data-support-reply="${ticket._id}">
        <label class="chat-file"><input type="file" name="attachments" accept="image/jpeg,image/png,image/webp,image/gif,application/pdf,text/plain" multiple><span><svg class="ticket-icon-paperclip" viewBox="0 0 24 24" aria-hidden="true"><path d="m21.4 11.1-9.1 9.1a6 6 0 0 1-8.5-8.5L13 2.6a4 4 0 0 1 5.7 5.6l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5"></path></svg><b>پیوست</b></span></label>
        <textarea class="input chat-textarea" name="message" rows="1" maxlength="3000" placeholder="پیام خود را بنویسید..."></textarea>
        <button class="chat-send" aria-label="ارسال پیام" title="ارسال پیام"><svg class="ticket-icon-send" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5"></path><path d="m6.5 10.5 5.5-5.5 5.5 5.5"></path></svg><b>ارسال</b></button>
      </form>
    </section>`;
  chat.querySelector('.support-chat-body')?.scrollTo({ top: chat.querySelector('.support-chat-body').scrollHeight });
  chat.querySelector('[data-support-close]')?.addEventListener('click', closeSupportChat);
  chat.querySelector('[data-support-reply] [name="message"]')?.addEventListener('keydown', submitOnEnter);
  chat.querySelector('[data-support-reply]')?.addEventListener('submit', sendSupportReply);
  bindChatComposer(chat.querySelector('[data-support-reply]'));
  connectTicketRealtime({
    ticketId: realtimeTicketId,
    onUpdate: (event) => {
      if (String(event?.ticketId || '') !== realtimeTicketId || window.supportReplySending) return;
      refreshSupportChatMessages(realtimeTicketId);
    },
    onStatus: (connected) => chat.querySelector('.support-chat')?.classList.toggle('is-live', connected)
  });
}

/**
 * Pull the ticket and fold in whatever is new.
 *
 * The socket only signals that something changed, so the content still has to
 * be fetched; what changed is that the result is appended rather than used to
 * rebuild the section. A ticket that has been closed or removed still falls
 * back to the full path, which knows how to tear the chat down.
 */
async function refreshSupportChatMessages(ticketId) {
  if (window.supportChatLoading || window.supportReplySending) return;
  const token = localStorage.getItem(SUPPORT_TICKET_TOKEN_KEY) || '';
  const payload = await api('/contact/tickets/' + encodeURIComponent(ticketId), {
    headers: token ? { 'X-Ticket-Token': token } : {}
  }).catch(() => null);
  const ticket = payload?.ticket;
  if (!ticket || ticket.status === 'closed') {
    loadSupportChat();
    return;
  }
  if (!appendSupportMessages(ticket)) renderSupportChat(ticket);
}

async function loadSupportChat() {
  if (window.supportChatLoading || window.supportReplySending) return;
  window.supportChatLoading = true;
  try {
    const ticketId = localStorage.getItem(SUPPORT_TICKET_ID_KEY);
    const token = localStorage.getItem(SUPPORT_TICKET_TOKEN_KEY) || '';
    if (ticketId) {
      setSupportStartVisible(false);
      const stored = await api('/contact/tickets/' + encodeURIComponent(ticketId), { headers: token ? { 'X-Ticket-Token': token } : {} }).catch(() => null);
      if (stored?.ticket && stored.ticket.status !== 'closed') {
        renderSupportChat(stored.ticket);
        return;
      }
      forgetSupportTicket();
    }

    const active = await api('/contact/tickets/active').catch(() => null);
    if (active?.ticket && active.ticket.status !== 'closed') {
      rememberSupportTicket(active.ticket, active.ticketToken);
      renderSupportChat(active.ticket);
      return;
    }

    $('#supportChat')?.replaceChildren();
    disconnectTicketRealtime();
    setSupportStartVisible(true);
    hydrateContactForm();
  } finally {
    window.supportChatLoading = false;
  }
}

async function sendSupportReply(event) {
  event.preventDefault();
  const form = event.target;
  const message = String(form.elements.message?.value || '').trim();
  const files = [...(form.elements.attachments?.files || [])];
  if (!message && !files.length) { toast('متن پیام یا یک فایل پیوست را انتخاب کنید'); return; }
  const formData = new FormData();
  formData.set('message', message);
  formData.set('ticketToken', localStorage.getItem(SUPPORT_TICKET_TOKEN_KEY) || '');
  files.forEach((file) => formData.append('attachments', file, file.name));
  window.supportReplySending = true;
  form.querySelectorAll('button, textarea, input').forEach((field) => { field.disabled = true; });
  try {
    const result = await apiForm('/contact/tickets/' + form.dataset.supportReply + '/replies', formData).catch((error) => ({ message: error.message }));
    toast(result.message);
    if (result.ticket) {
      // Append rather than rebuild, so the composer keeps its place and the
      // thread does not flash for the person who just sent the message.
      if (!appendSupportMessages(result.ticket)) renderSupportChat(result.ticket);
      form.reset();
      const status = form.querySelector('[data-file-status]');
      if (status) status.textContent = 'فایلی انتخاب نشده';
      const body = document.querySelector('.customer-support-chat .support-chat-body');
      if (body) body.scrollTo({ top: body.scrollHeight, behavior: 'smooth' });
    }
  } finally {
    window.supportReplySending = false;
    // These were disabled before the request. Re-enabling them only on success
    // meant a failed send left the customer with a composer they could not type
    // in again until they reloaded the page.
    form.querySelectorAll('button, textarea, input').forEach((field) => { field.disabled = false; });
    form.elements.message?.focus();
  }
}

async function closeSupportChat() {
  const ticketId = localStorage.getItem(SUPPORT_TICKET_ID_KEY);
  if (!ticketId) return;
  if (!await prettyConfirm('بستن و حذف تیکت', 'این گفت‌وگو بسته و از فهرست شما حذف شود؟', 'بله، حذف شود')) return;
  const result = await api('/contact/tickets/' + ticketId + '/close', { method: 'PATCH', body: { ticketToken: localStorage.getItem(SUPPORT_TICKET_TOKEN_KEY) || '' } }).catch((error) => ({ message: error.message }));
  toast(result.message);
  if (!result.ticket) return;
  forgetSupportTicket();
  disconnectTicketRealtime();
  $('#supportChat')?.replaceChildren();
  setSupportStartVisible(true);
  hydrateContactForm();
}

function bindFileFeedback(scope = document) {
  scope.querySelectorAll('input[type="file"]').forEach((input) => {
    if (input.dataset.fileFeedbackBound) return;
    input.dataset.fileFeedbackBound = 'true';
    input.addEventListener('change', () => {
      const count = input.files?.length || 0;
      const form = input.closest('form');
      form?.querySelector('.file-feedback')?.remove();
      input.closest('.chat-file')?.classList.toggle('has-file', count > 0);
      const label = input.closest('.chat-file')?.querySelector('b');
      if (label) label.textContent = count ? `${count.toLocaleString('fa-IR')} فایل` : 'پیوست';
      if (!count) return;
      form?.insertAdjacentHTML('beforeend', `<small class="file-feedback">${count.toLocaleString('fa-IR')} فایل آماده ارسال است</small>`);
    });
  });
}

function bindChatComposer(form) {
  if (!form) return;
  bindFileFeedback(form);
  const textarea = form.querySelector('.chat-textarea');
  if (!textarea || textarea.dataset.autoGrowBound) return;
  textarea.dataset.autoGrowBound = 'true';
  const resize = () => {
    textarea.style.height = 'auto';
    const nextHeight = Math.min(Math.max(textarea.scrollHeight, 48), 144);
    textarea.style.height = `${nextHeight}px`;
    textarea.style.overflowY = textarea.scrollHeight > 144 ? 'auto' : 'hidden';
  };
  textarea.addEventListener('input', resize);
  resize();
}


// The native file input reports "No file chosen" in English and cannot be
// relabelled, so the control is styled and the selection is echoed in Persian.
function bindSupportFilePicker() {
  const input = document.querySelector('[data-file-input]');
  const status = document.querySelector('[data-file-status]');
  if (!input || !status || input.dataset.bound === 'true') return;
  input.dataset.bound = 'true';
  input.addEventListener('change', () => {
    const files = [...(input.files || [])];
    if (!files.length) {
      status.textContent = 'فایلی انتخاب نشده';
      status.classList.remove('has-files');
      return;
    }
    status.textContent = files.length === 1
      ? files[0].name
      : `${files.length.toLocaleString('fa-IR')} فایل انتخاب شد`;
    status.classList.add('has-files');
  });
}

function hydrateContactForm() {
  bindSupportFilePicker();
  const form = $('#contactForm');
  if (!form) return;
  const user = currentAuth.user;
  if (!user) return;
  const values = { fullName: user.fullName, mobile: user.mobile, email: user.email };
  for (const [name, value] of Object.entries(values)) {
    const field = form.elements[name] || form.querySelector(`[name="${name}"]`);
    if (field && value) { field.value = value; field.readOnly = true; field.classList.add('is-locked'); }
  }
  form.dataset.hydrated = 'true';
}

function contactForm() {
  hydrateContactForm();
  setSupportStartVisible(false);
  bindFileFeedback(document);
  loadSupportChat();
  if (!window.supportTicketStorageBound) {
    window.supportTicketStorageBound = true;
    window.addEventListener('storage', (event) => {
      if ([SUPPORT_TICKET_ID_KEY, SUPPORT_TICKET_TOKEN_KEY].includes(event.key)) loadSupportChat();
    });
  }
  $('#contactForm')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = event.target.querySelector('button[type="submit"]');
    setButtonBusy(submit, true, 'در حال ارسال…');
    try {
      const result = await apiForm('/contact', new FormData(event.target));
      toast(result.message);
      if (result.ticket) {
        rememberSupportTicket(result.ticket, result.ticketToken);
        renderSupportChat(result.ticket);
      }
    } catch (error) {
      toast(error.message);
    } finally {
      if (document.body.contains(submit)) setButtonBusy(submit, false);
    }
  });
}

