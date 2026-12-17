#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const target = process.argv[2] || 'http://127.0.0.1:3000/';
const out = process.argv[3] || path.join('screenshots', `${new Date().toISOString().replace(/[:.]/g, '-')}.png`);
const width = Math.max(320, Number(process.argv[4]) || 1440);
const height = Math.max(480, Number(process.argv[5]) || 1100);

function installedChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'
  ].filter(Boolean);
  return candidates.find((candidate) => fs.existsSync(candidate));
}

(async () => {
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const executablePath = installedChrome();
  const browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  await page.goto(target, { waitUntil: 'networkidle', timeout: 45000 });
  await page.screenshot({ path: out, fullPage: true });
  await browser.close();
  console.log(`Screenshot saved: ${out}`);
})().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
