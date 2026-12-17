const { AdminLog } = require('../models');
const logger = require('../utils/logger');

function audit(action, entity) {
  return async (req, res, next) => {
    res.on('finish', async () => {
      if (res.statusCode >= 400 || !req.session?.user) return;
      try {
        await AdminLog.create({
          admin: req.session.user.id,
          action,
          entity,
          entityId: req.params.id,
          ip: req.ip,
          userAgent: req.get('user-agent'),
          metadata: { requestId: req.id, method: req.method, path: req.path }
        });
      } catch (error) {
        logger.warn('audit log failed', { error: error.message });
      }
    });
    next();
  };
}
module.exports = audit;
