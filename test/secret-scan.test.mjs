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
