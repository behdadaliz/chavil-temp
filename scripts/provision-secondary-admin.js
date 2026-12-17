const { connectDatabase } = require('../src/config/database');
const { upsertSecondaryAdminFromEnv } = require('../src/services/adminBootstrap');

async function provisionSecondaryAdmin() {
  await connectDatabase();
  const admin = await upsertSecondaryAdminFromEnv();
  if (!admin) throw new Error('SECOND_ADMIN_USERNAME and SECOND_ADMIN_PASSWORD are required');
  console.log(`Second admin account is ready without MFA: ${admin.username}`);
}

provisionSecondaryAdmin()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
