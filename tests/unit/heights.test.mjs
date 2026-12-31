import test from 'node:test';
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';

// In the Android app Chrome's dvh is too tall for the first seconds, and the lowest buttons lie behind Android's bar (src/ui/heights.css).
test('heights come from --dvh, never straight from dvh', () => {
  const straight = globSync('src/**/*.{css,js,html}').flatMap(f => (readFileSync(f, 'utf8').match(/[^;{}\n]*\ddvh\b[^;}\n]*/g) || []).map(line => `${f}: ${line.trim()}`));
  assert.deepEqual(straight, ['src/ui/heights.css: --dvh: 1dvh']);
});
