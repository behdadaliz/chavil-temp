const bcrypt = require('bcryptjs');

const { connectDatabase } = require('../src/config/database');
const { User, Wallet } = require('../src/models');
const { cleanEnvSecret } = require('../src/services/adminBootstrap');

function requiredEnv(name) {
  const value = process.env[name];
  if (!value || !value.trim()) {
    throw new Error(`${name} is required for safe admin reset`);
  }
  return value.trim();
}

async function resetAdmin() {
  await connectDatabase();

  const username = requiredEnv('SEED_ADMIN_USERNAME').toLowerCase();
  const password = cleanEnvSecret(requiredEnv('SEED_ADMIN_PASSWORD'));
  if (password.length < 14) {
    throw new Error('SEED_ADMIN_PASSWORD must be at least 14 characters');
  }
  const email = process.env.SEED_ADMIN_EMAIL || `${username}@chavill.local`;
  const mobile = process.env.SEED_ADMIN_MOBILE || '09120000000';

  const passwordHash = await bcrypt.hash(password, 12);
  const admin = await User.findOneAndUpdate(
    { username },
    {
      $set: {
        fullName: process.env.SEED_ADMIN_FULL_NAME || 'مدیر چویل',
        username,
        email,
        mobile,
        passwordHash,
        role: 'admin',
        status: 'active',
        activeSessions: []
      },
      $unset: {
        deletedAt: 1
      },
      $setOnInsert: {
        referralCode: 'ADMIN'
      }
    },
    {
      upsert: true,
      returnDocument: 'after',
      runValidators: true
    }
  );

  await Wallet.findOneAndUpdate(
    { user: admin._id },
    { user: admin._id },
    { upsert: true }
  );

  const verifiedAdmin = await User.findById(admin._id).select('+passwordHash role status');
  const passwordMatches = await bcrypt.compare(password, verifiedAdmin.passwordHash);
  if (!passwordMatches || verifiedAdmin.role !== 'admin' || verifiedAdmin.status !== 'active') {
    throw new Error('Admin reset verification failed');
  }

  console.log(`Admin account is ready: ${admin.username}`);
  process.exit(0);
}

resetAdmin().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
