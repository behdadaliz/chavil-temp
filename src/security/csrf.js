const { csrfSync } = require('csrf-sync');

module.exports = csrfSync({
  getTokenFromRequest: (req) => req.get('x-csrf-token') || req.get('csrf-token'),
  skipCsrfProtection: (req) => req.path === '/api/analytics/click'
});
