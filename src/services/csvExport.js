const AppError = require('../utils/AppError');

function serializedValue(value) {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function csvCell(value) {
  const isNumber = typeof value === 'number' && Number.isFinite(value);
  let text = serializedValue(value);
  if (!isNumber && /^[\s]*[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

function createCsv(columns, rows) {
  if (!Array.isArray(columns) || !columns.length || !Array.isArray(rows)) {
    throw new AppError('ساختار خروجی CSV معتبر نیست', 500);
  }
  const header = columns.map((column) => csvCell(column.label)).join(',');
  const lines = rows.map((row) => columns.map((column) => csvCell(
    typeof column.value === 'function' ? column.value(row) : row?.[column.key]
  )).join(','));
  return `\uFEFF${[header, ...lines].join('\r\n')}`;
}

function sendCsv(res, filename, columns, rows) {
  const safeFilename = String(filename || 'chavill-export.csv').replace(/[^a-zA-Z0-9._-]/g, '-');
  res.set({
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${safeFilename}"`,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store, max-age=0'
  });
  res.send(createCsv(columns, rows));
}

module.exports = { csvCell, createCsv, sendCsv };
