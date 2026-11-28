const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..');

test('MediBot SVG branding assets exist and are referenced across product routes', () => {
  const markPath = path.join(root, 'public', 'assets', 'medibot-mark.svg');
  const wordmarkPath = path.join(root, 'public', 'assets', 'medibot-wordmark.svg');

  assert.ok(fs.existsSync(markPath));
  assert.ok(fs.existsSync(wordmarkPath));
  assert.match(fs.readFileSync(markPath, 'utf8'), /<svg[\s\S]*MediBot/);

  for (const routeFile of ['index.html', 'admin.html', 'onboarding.html']) {
    const html = fs.readFileSync(path.join(root, 'public', routeFile), 'utf8');
    assert.match(html, /\/assets\/medibot-mark\.svg/);
  }
});

test('public booking form does not preselect an appointment date or time', () => {
  const html = fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8');
  assert.doesNotMatch(html, /slot-chip selected/);
  assert.match(html, /id="timeSlot"[^>]*value=""|value=""[^>]*id="timeSlot"/);

  const app = fs.readFileSync(path.join(root, 'public', 'js', 'app.js'), 'utf8');
  assert.doesNotMatch(app, /dateInput\.value\s*=\s*today/);
  assert.match(app, /Please select a preferred time slot/);
});
