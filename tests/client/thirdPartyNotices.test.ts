import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildThirdPartyNotices } from '../../scripts/thirdPartyNotices';

test('every shipped package is listed with its license text', () => {
  const notices = buildThirdPartyNotices(process.cwd());
  const { dependencies } = JSON.parse(readFileSync('package.json', 'utf8')) as { dependencies: Record<string, string> };
  for (const name of [...Object.keys(dependencies), 'scheduler', '@dnd-kit/core']) {
    assert.match(notices, new RegExp(`^${name.replace(/[.]/g, '\\.')} \\d`, 'm'), name);
  }
  assert.doesNotMatch(notices, /^(vite|typescript) \d/m);
});

test('the GPL engine comes with its license and exact source', () => {
  const notices = buildThirdPartyNotices(process.cwd());
  assert.match(notices, /stockfish\.wasm 0\.10\.0\nLicense: GPL-3\.0\nSource: https:\/\/github\.com\/niklasf\/stockfish\.wasm\/tree\/[0-9a-f]{40}/);
  assert.match(notices, /GNU GENERAL PUBLIC LICENSE\s+Version 3/);
});
