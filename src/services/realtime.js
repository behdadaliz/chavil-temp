const { EventEmitter } = require('events');

const realtimeEvents = new EventEmitter();
realtimeEvents.setMaxListeners(0);

function publicEvent(event) {
  if (!event) return event;
  if (event.payload?.userId || event.payload?.audience === 'admin') return null;
  if (event.type !== 'content:update') return null;
  const resource = String(event.payload?.resource || '').slice(0, 80);
  return { type: event.type, payload: resource ? { resource } : {}, at: event.at };
}

function publishLiveEvent(type, payload = {}) {
  realtimeEvents.emit('message', { type, payload, at: new Date().toISOString() });
}

module.exports = { realtimeEvents, publishLiveEvent, publicEvent };
