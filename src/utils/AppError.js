class AppError extends Error {
  /**
   * `details.field` names the form input the message is about, so a validation
   * failure can be shown beside the offending box instead of as a page-level
   * message the reader then has to match up to a field themselves. It is only
   * ever a field name -- never anything about the server's internals.
   */
  constructor(message, statusCode = 400, details = {}) {
    super(message);
    this.statusCode = statusCode;
    this.isOperational = true;
    if (details && details.field) this.field = String(details.field);
  }
}
module.exports = AppError;
