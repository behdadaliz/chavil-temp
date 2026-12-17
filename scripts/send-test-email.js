const { sendTestEmail } = require('../src/services/broadcast');

async function main() {
  const recipient = String(process.argv[2] || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
    throw new Error('نشانی گیرنده را وارد کنید: npm run email:test -- you@example.com');
  }

  const info = await sendTestEmail(recipient);
  console.log(`سرور SMTP ایمیل آزمایشی ${recipient} را در صف قرار داد؛ این پاسخ تحویل نهایی نیست.`);
  if (info.messageId) console.log(`Message ID: ${info.messageId}`);
  if (info.response) console.log(`SMTP response: ${info.response}`);
}

main().catch((error) => {
  console.error(error.message || error);
  process.exitCode = 1;
});
