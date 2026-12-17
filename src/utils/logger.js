function redact(value) {
  if (!value || typeof value !== 'object') return value;
  const copy = Array.isArray(value) ? [...value] : { ...value };
  for (const key of Object.keys(copy)) {
    if (/password|secret|token|merchant|cookie|authorization/i.test(key)) copy[key] = '[REDACTED]';
    else if (typeof copy[key] === 'object') copy[key] = redact(copy[key]);
  }
  return copy;
}
function log(level, message, meta = {}) {
  const payload = { level, message, time: new Date().toISOString(), ...redact(meta) };
  console[level === 'error' ? 'error' : 'log'](JSON.stringify(payload));
}
module.exports = { info: (m, meta) => log('info', m, meta), warn: (m, meta) => log('warn', m, meta), error: (m, meta) => log('error', m, meta), redact };
