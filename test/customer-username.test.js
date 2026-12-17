const test = require('node:test');
const assert = require('node:assert/strict');
const {
  randomCustomerUsername,
  createAvailableCustomerUsername
} = require('../src/services/customerUsername');

test('نام کاربری خودکار با پیشوند چویل و عدد ده‌رقمی ساخته می‌شود', () => {
  assert.match(randomCustomerUsername(), /^chavil-user\d{10}$/);
});

test('نام کاربری خودکار تکراری انتخاب نمی‌شود', async () => {
  let checks = 0;
  const UserModel = {
    async exists() {
      checks += 1;
      return checks === 1;
    }
  };

  const username = await createAvailableCustomerUsername(UserModel);
  assert.match(username, /^chavil-user\d{10}$/);
  assert.equal(checks, 2);
});
