const crypto = require('crypto');

const CUSTOMER_USERNAME_PREFIX = 'chavil-user';
const MAX_USERNAME_ATTEMPTS = 12;

function randomCustomerUsername() {
  const suffix = crypto.randomInt(1_000_000_000, 10_000_000_000);
  return `${CUSTOMER_USERNAME_PREFIX}${suffix}`;
}

async function createAvailableCustomerUsername(UserModel) {
  for (let attempt = 0; attempt < MAX_USERNAME_ATTEMPTS; attempt += 1) {
    const username = randomCustomerUsername();
    if (!await UserModel.exists({ username })) return username;
  }
  throw new Error('ساخت نام کاربری خودکار ممکن نشد؛ دوباره تلاش کنید');
}

module.exports = {
  CUSTOMER_USERNAME_PREFIX,
  randomCustomerUsername,
  createAvailableCustomerUsername
};
