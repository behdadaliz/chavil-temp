const crypto = require('crypto');
const mongoose = require('mongoose');
const { Server } = require('socket.io');
const { realtimeEvents } = require('./realtime');
const { isAllowedOrigin } = require('../security/policy');

function tokenHash(token = '') {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function hashesMatch(left = '', right = '') {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function wrapMiddleware(middleware) {
  return (request, response, next) => middleware(request, response, next);
}

function attachTicketSocket(httpServer, sessionMiddleware, { SupportTicket, User, allowedOrigins = [], allowDevelopmentOrigin = false } = {}) {
  if (!httpServer || !sessionMiddleware || !SupportTicket || !User) throw new Error('Ticket socket dependencies are incomplete');
  const io = new Server(httpServer, {
    path: '/socket.io',
    serveClient: true,
    transports: ['websocket', 'polling'],
    maxHttpBufferSize: 100 * 1024,
    pingInterval: 25000,
    pingTimeout: 20000,
    allowRequest(request, callback) {
      const origin = request.headers.origin;
      callback(null, isAllowedOrigin(origin, allowedOrigins, allowDevelopmentOrigin));
    }
  });
  io.engine.use(wrapMiddleware(sessionMiddleware));

  io.on('connection', (socket) => {
    let joinedTicketRoom = '';
    let joinWindowStartedAt = Date.now();
    let joinAttempts = 0;
    const allowJoinAttempt = () => {
      if (Date.now() - joinWindowStartedAt > 60000) {
        joinWindowStartedAt = Date.now();
        joinAttempts = 0;
      }
      joinAttempts += 1;
      return joinAttempts <= 12;
    };
    const leaveTicketRoom = () => {
      if (joinedTicketRoom) socket.leave(joinedTicketRoom);
      joinedTicketRoom = '';
    };

    socket.on('ticket:join', async (payload = {}, acknowledge = () => {}) => {
      try {
        if (!allowJoinAttempt()) return acknowledge({ ok: false, message: 'تعداد تلاش برای اتصال بیش از حد مجاز است' });
        const ticketId = String(payload.ticketId || '');
        if (!mongoose.isValidObjectId(ticketId)) return acknowledge({ ok: false, message: 'شناسه تیکت معتبر نیست' });
        const session = socket.request.session || {};
        const userId = session.user?.id;
        const role = session.user?.role;
        const ticket = await SupportTicket.findById(ticketId).select('user guestTokenHash status deletedAt').lean();
        if (!ticket || ticket.deletedAt) return acknowledge({ ok: false, message: 'تیکت پیدا نشد' });

        let allowed = false;
        if (role === 'admin' && userId) {
          allowed = Boolean(await User.exists({ _id: userId, role: 'admin', status: 'active', deletedAt: { $exists: false } }));
        } else if (userId && String(ticket.user || '') === String(userId)) {
          allowed = Boolean(await User.exists({ _id: userId, status: 'active', deletedAt: { $exists: false } }));
        } else {
          const token = String(payload.ticketToken || session.guestTicketTokens?.[ticketId] || '');
          allowed = Boolean(token && ticket.guestTokenHash && hashesMatch(tokenHash(token), ticket.guestTokenHash));
        }
        if (!allowed) return acknowledge({ ok: false, message: 'دسترسی به این تیکت مجاز نیست' });
        leaveTicketRoom();
        joinedTicketRoom = `ticket:${ticketId}`;
        await socket.join(joinedTicketRoom);
        return acknowledge({ ok: true, ticketId });
      } catch {
        return acknowledge({ ok: false, message: 'اتصال زنده تیکت برقرار نشد' });
      }
    });

    socket.on('ticket:admin:join', async (acknowledge = () => {}) => {
      try {
        if (!allowJoinAttempt()) return acknowledge({ ok: false, message: 'تعداد تلاش برای اتصال بیش از حد مجاز است' });
        const sessionUser = socket.request.session?.user;
        const allowed = sessionUser?.id && sessionUser.role === 'admin' && await User.exists({ _id: sessionUser.id, role: 'admin', status: 'active', deletedAt: { $exists: false } });
        if (!allowed) return acknowledge({ ok: false, message: 'دسترسی مدیریت تأیید نشد' });
        await socket.join('admin:tickets');
        return acknowledge({ ok: true });
      } catch {
        return acknowledge({ ok: false, message: 'اتصال زنده مدیریت برقرار نشد' });
      }
    });

    socket.on('ticket:leave', () => {
      leaveTicketRoom();
      socket.leave('admin:tickets');
    });
  });

  const forwardTicketUpdate = (event) => {
    if (event?.type !== 'ticket:update' || !event.payload?.ticketId) return;
    const safePayload = {
      ticketId: String(event.payload.ticketId),
      closed: Boolean(event.payload.closed),
      deleted: Boolean(event.payload.deleted),
      at: event.at
    };
    io.to(`ticket:${safePayload.ticketId}`).emit('ticket:update', safePayload);
    io.to('admin:tickets').emit('ticket:update', safePayload);
  };
  realtimeEvents.on('message', forwardTicketUpdate);
  io.engine.on('close', () => realtimeEvents.off('message', forwardTicketUpdate));
  return io;
}

module.exports = { attachTicketSocket };
