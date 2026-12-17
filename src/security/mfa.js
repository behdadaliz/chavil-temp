const crypto = require('crypto');
const { generateSecret, generateURI, verify } = require('otplib');
const env = require('../config/env');

const RECOVERY_CODE_COUNT = 8;

function requireMfaKey() {
  if (!env.mfaEncryptionKey) {
    const error = new Error('MFA_ENCRYPTION_KEY is not configured');
    error.code = 'MFA_NOT_CONFIGURED';
    throw error;
  }
  return env.mfaEncryptionKey;
}

function encryptSecret(secret) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', requireMfaKey(), iv);
  const encrypted = Buffer.concat([cipher.update(String(secret), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ['v1', iv.toString('base64url'), tag.toString('base64url'), encrypted.toString('base64url')].join('.');
}

function decryptSecret(payload) {
  const [version, iv, tag, encrypted] = String(payload || '').split('.');
  if (version !== 'v1' || !iv || !tag || !encrypted) throw new Error('Invalid encrypted MFA secret');
  const decipher = crypto.createDecipheriv('aes-256-gcm', requireMfaKey(), Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(encrypted, 'base64url')), decipher.final()]).toString('utf8');
}

function normalizeRecoveryCode(value) {
  return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function hashRecoveryCode(value) {
  return crypto.createHmac('sha256', requireMfaKey()).update(normalizeRecoveryCode(value)).digest('hex');
}

function generateRecoveryCodes() {
  return Array.from({ length: RECOVERY_CODE_COUNT }, () => {
    const raw = crypto.randomBytes(10).toString('hex').toUpperCase();
    return raw.match(/.{1,5}/g).join('-');
  });
}

function cleanTotpLabel(value, fallback) {
  const normalized = String(value || '')
    .trim()
    .replace(/^["']+|["']+$/g, '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim();
  return (normalized || fallback).slice(0, 120);
}

function createEnrollment({ issuer, label }) {
  const secret = generateSecret();
  const recoveryCodes = generateRecoveryCodes();
  const safeIssuer = cleanTotpLabel(issuer, 'Chavill');
  const safeLabel = cleanTotpLabel(label, 'account');
  return {
    secret,
    encryptedSecret: encryptSecret(secret),
    uri: generateURI({ issuer: safeIssuer, label: safeLabel, secret }),
    recoveryCodes,
    recoveryCodeHashes: recoveryCodes.map(hashRecoveryCode)
  };
}

async function verifyTotp({ encryptedSecret, token, afterTimeStep }) {
  if (!/^\d{6}$/.test(String(token || ''))) return { valid: false };
  return verify({
    secret: decryptSecret(encryptedSecret),
    token: String(token),
    epochTolerance: 30,
    ...(Number.isInteger(afterTimeStep) ? { afterTimeStep } : {})
  });
}

module.exports = {
  createEnrollment,
  verifyTotp,
  hashRecoveryCode,
  encryptSecret,
  decryptSecret,
  normalizeRecoveryCode
};
