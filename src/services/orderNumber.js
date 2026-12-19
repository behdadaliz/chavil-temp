const { Counter } = require('../models');

async function generateOrderNumber(session) {
  const year = new Date().getFullYear();
  const counter = await Counter.findOneAndUpdate(
    { key: `order-${year}` },
    { $inc: { sequence: 1 } },
    { returnDocument: 'after', upsert: true, session }
  );
  return `CHV-${year}-${String(counter.sequence).padStart(6, '0')}`;
}

module.exports = { generateOrderNumber };
