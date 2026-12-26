import test from 'node:test';
import assert from 'node:assert/strict';
import { looksLikePlaceholder, scanText } from '../scripts/secret-scan.mjs';

test('placeholder detection only skips the complete fixture value', () => {
  assert.equal(looksLikePlaceholder('abcdefghijklmnop'), true);
  assert.equal(looksLikePlaceholder('sk_live_abcdefghijklmnop1234'), true);
  assert.equal(looksLikePlaceholder('GOCSPX-abcdefghijklmnop1234'), true);
  // A real-looking key that merely contains the old fixture substring must
  // still be reported.
  const keyWithFixtureSubstring = ['sk', 'proj', 'abcdefgh', 'Q9w8E7r6T5y4U3i2O1p0'].join('-');
  assert.equal(looksLikePlaceholder(keyWithFixtureSubstring), false);
  assert.ok(scanText(`OPENAI_API_KEY=${keyWithFixtureSubstring}`, 'fixture.txt').some((item) => item.type === 'openai-or-anthropic-key'));
});

test('existing placeholder fixtures stay clean', () => {
  assert.deepEqual(scanText('token: abcdefghijklmnop', 'fixture.txt'), []);
  assert.deepEqual(scanText('sk_live_abcdefghijklmnop1234', 'fixture.txt'), []);
  assert.deepEqual(scanText('GOCSPX-abcdefghijklmnop1234', 'fixture.txt'), []);
});

test('fine-grained GitHub tokens are reported without echoing the value', () => {
  const token = ['github', 'pat', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6'].join('_');
  const findings = scanText(`token = ${token}`, 'fixture.txt');
  assert.ok(findings.some((item) => item.type === 'github-token'));
  assert.equal(JSON.stringify(findings).includes(token), false);
});

test('JWTs are reported', () => {
  const jwt = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiJ1c2VyXzQyIn0', 'SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c'].join('.');
  const findings = scanText(`Authorization: Bearer ${jwt}`, 'fixture.txt');
  assert.ok(findings.some((item) => item.type === 'jwt'));
});

test('AWS secret access keys are reported', () => {
  const secret = ['Q9w8E7r6T5y4U3i2O1p', '0A9s8D7f6G5h4J3k2ZxQw'].join('');
  assert.equal(secret.length, 40);
  const findings = scanText(`awsSecretAccessKey = "${secret}"`, 'fixture.txt');
  assert.ok(findings.some((item) => item.type === 'aws-secret-access-key'));
});

test('high-entropy keys containing example, dummy, fake, sample, or xxxx are still reported', () => {
  for (const marker of ['example', 'dummy', 'fake', 'sample', 'xxxx']) {
    for (const suffix of [
      `${marker}A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6`,
      `${marker}AbCdEfGhIjKlMnOpQrStUvWxYz`,
    ]) {
      const key = ['sk', 'proj', suffix].join('-');
      assert.equal(looksLikePlaceholder(key), false, key);
      const findings = scanText(`OPENAI_API_KEY=${key}`, 'fixture.txt');
      assert.ok(findings.some((item) => item.type === 'openai-or-anthropic-key'), key);
    }
  }
});
test('anchored placeholder labels and fixture prefixes remain skipped', () => {
  for (const value of [
    'example', 'sample', 'dummy', 'fake', 'xxxx', 'test-token',
    'meta-token', 'client-secret', 'your-token', 'your-api-key',
    'x-rollback-test-token', 'YOUTUBE-SECRET-VALUE-123',
    'https://user:pass@example.com/pic.jpg',
  ]) {
    assert.equal(looksLikePlaceholder(value), true, value);
  }
});
test('high-entropy values hidden inside placeholder-like labels are reported', () => {
  const middles = [
    'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6',
    'AbCdEfGhIjKlMnOpQrStUvWxYz',
  ];
  for (const middle of middles) {
    for (const value of [
      `test-${middle}-token`,
      `api-${middle}-key`,
      `client-${middle}-secret`,
      `your-${middle}-token`,
    ]) {
      assert.equal(looksLikePlaceholder(value), false, value);
      assert.ok(scanText(`TOKEN="${value}"`, 'x').length > 0, value);
    }
  }
  const exact = 'test-A1b2C3d4E5f6G7h8I9j0-token';
  const findings = scanText(`TOKEN="${exact}"`, 'x');
  assert.ok(findings.some((item) => item.type === 'sensitive-assignment'), exact);
});
