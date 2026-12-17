const env = require('../config/env');

/**
 * What is switched on, reported once at boot.
 *
 * Both web push and the shipping SMS are designed to degrade silently when
 * their configuration is absent -- an order must never fail because a push key
 * or an SMS template is missing. The cost of that is a feature which does
 * nothing and says nothing, which is exactly how both of them sat broken in
 * production while every test passed.
 *
 * So the state is stated plainly at startup, with the reason when something is
 * off. Never the values: an API key or a VAPID private key must not reach a log
 * line, only whether one is present.
 */

function webPushReadiness() {
  const missing = [];
  if (!env.webPush.publicKey) missing.push('VAPID_PUBLIC_KEY');
  if (!env.webPush.privateKey) missing.push('VAPID_PRIVATE_KEY');
  return {
    feature: 'web push',
    enabled: env.webPush.enabled,
    reason: missing.length ? `تنظیم نشده: ${missing.join('، ')}` : '',
    detail: { subject: env.webPush.subject, publicKeyPresent: Boolean(env.webPush.publicKey) }
  };
}

function shippingSmsReadiness() {
  const missing = [];
  if (!env.smsIr.apiKey) missing.push('SMS_IR_API_KEY');
  if (!env.smsIr.shippingTemplateId) missing.push('SMS_IR_SHIPPING_TEMPLATE_ID');
  if (!env.smsIr.lineNumber) missing.push('SMS_IR_LINE_NUMBER');
  const templateId = Number(env.smsIr.shippingTemplateId);
  const templateUsable = Number.isSafeInteger(templateId) && templateId > 0;
  if (env.smsIr.shippingTemplateId && !templateUsable) missing.push('SMS_IR_SHIPPING_TEMPLATE_ID (عدد معتبر نیست)');
  return {
    feature: 'shipping sms',
    enabled: Boolean(env.smsIr.apiKey && templateUsable),
    reason: missing.length ? `تنظیم نشده: ${missing.join('، ')}` : '',
    detail: { provider: env.smsProvider, templateId: templateUsable ? templateId : null }
  };
}

function verifySmsReadiness() {
  const templateId = Number(env.smsIr.verifyTemplateId);
  const usable = Boolean(env.smsIr.apiKey) && Number.isSafeInteger(templateId) && templateId > 0;
  return {
    feature: 'verify sms',
    enabled: usable,
    reason: usable ? '' : 'تنظیم نشده: SMS_IR_API_KEY یا SMS_IR_VERIFY_TEMPLATE_ID',
    detail: { provider: env.smsProvider }
  };
}

function featureReadiness() {
  return [webPushReadiness(), shippingSmsReadiness(), verifySmsReadiness()];
}

/** Log one line per optional feature, so a silent one is obvious in the logs. */
function reportFeatureReadiness(logger) {
  for (const item of featureReadiness()) {
    if (item.enabled) logger.info(`${item.feature}: enabled`, item.detail);
    else logger.warn(`${item.feature}: DISABLED`, { reason: item.reason, ...item.detail });
  }
}

module.exports = { featureReadiness, reportFeatureReadiness, webPushReadiness, shippingSmsReadiness, verifySmsReadiness };
