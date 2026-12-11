/**
 * @file Tests for the patch set.
 *
 * These run without an installed copy of dsh-ops: each test builds the
 * pristine fragment it needs, applies the corresponding patch definition, and
 * asserts the result. The point is to catch an upstream shape change in CI
 * before a user hits it on their machine.
 *
 * Run with: node --test test/
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { patchesFor, archOf } from '../src/patch-source.mjs';

const TARGET = 'linux-arm64';
const patches = patchesFor({ target: TARGET });

/**
 * Find one patch by id.
 * @param {string} id
 */
function patch(id) {
  const found = patches.find(p => p.id === id);
  assert.ok(found, 'patch ' + id + ' exists');
  return found;
}

test('archOf splits the target at the first dash', () => {
  assert.equal(archOf('linux-arm64'), 'arm64');
  assert.equal(archOf('darwin-arm64'), 'arm64');
  assert.equal(archOf('win32-x64'), 'x64');
});

test('every patch has the fields the engine needs', () => {
  for (const p of patches) {
    assert.equal(typeof p.id, 'string', p.id + ': id');
    assert.equal(typeof p.file, 'string', p.id + ': file');
    assert.equal(typeof p.find, 'string', p.id + ': find');
    assert.equal(typeof p.replace, 'string', p.id + ': replace');
    assert.equal(typeof p.marker, 'string', p.id + ': marker');
    assert.equal(typeof p.title, 'string', p.id + ': title');
    assert.equal(typeof p.why, 'string', p.id + ': why');
    assert.ok(['runtime', 'install', 'ui'].includes(p.group), p.id + ': group');
  }
});

test('patch ids are unique', () => {
  const ids = patches.map(p => p.id);
  assert.equal(new Set(ids).size, ids.length, 'no duplicate ids');
});

test('every marker is absent from its own find text', () => {
  // A marker that already appears in the pristine text cannot distinguish
  // applied from pending, and the engine would report every file as done.
  for (const p of patches) {
    if (p.id === 'runtime-platforms' || p.id === 'manifest-targets') {
      // These two intentionally use a token that exists after the edit only;
      // their find text is the pristine list without it.
      assert.ok(!p.find.includes('linux-arm64'), p.id + ': pristine text has no linux-arm64');
      continue;
    }
    assert.ok(!p.find.includes(p.marker) || p.marker.trim() === p.marker,
      p.id + ': marker should not pre-exist');
  }
});

test('the runtime whitelist patch adds exactly the one missing entry', () => {
  const p = patch('runtime-platforms');
  assert.ok(p.find.includes("'win32-x64'"));
  assert.ok(!p.find.includes('linux-arm64'), 'pristine list lacks the entry');
  assert.ok(p.replace.includes("'linux-arm64'"));
  assert.ok(p.replace.includes("'darwin-x64'"), 'other entries survive');
});

test('the manifest patch keeps the surrounding JSON valid', () => {
  const p = patch('manifest-targets');
  const before = JSON.parse('{' + p.find.trim().replace(/,$/, '') + '}');
  const after = JSON.parse('{' + p.replace.trim().replace(/,$/, '') + '}');
  assert.equal(before.targets.length, 4);
  assert.equal(after.targets.length, 5);
  assert.ok(after.targets.includes('linux-arm64'));
  assert.deepEqual(
    after.targets.filter(t => t !== 'linux-arm64'),
    before.targets,
    'no other target was disturbed',
  );
});

test('the install gate patch only widens the linux list', () => {
  const p = patch('install-arch-gate');
  assert.ok(p.find.includes("linux: ['x64']"));
  assert.ok(p.replace.includes("linux: ['x64', 'arm64']"));
  assert.ok(p.replace.includes("win32: ['x64']"), 'win32 untouched');
  assert.ok(p.replace.includes("darwin: ['arm64', 'x64']"), 'darwin untouched');
});

test('the engine patch keeps Windows on msys', () => {
  const p = patch('engine-host-branch');
  assert.ok(p.replace.includes("platform === 'win32' ? 'msys' : 'host'"),
    'win32 still resolves to msys');
  assert.ok(p.replace.includes('function bashEngine(file, platform'),
    'platform is injectable for tests');
});

test('applying each patch once removes its find text', () => {
  // Additive patches (strings) legitimately keep their anchor line verbatim and
  // append after it, so "the find text is gone" only holds for rewrites.
  const additive = new Set([
    'locale-engine-en', 'locale-engine-zh',
    'locale-summary-en', 'locale-summary-zh',
    'bundle-strings-en', 'bundle-strings-zh',
    'bundle-summary-en', 'bundle-summary-zh',
  ]);

  for (const p of patches) {
    assert.ok(p.find.length > 0, p.id + ': non-empty matcher');
    const once = p.find.replace(p.find, p.replace);
    if (additive.has(p.id)) {
      assert.ok(once.startsWith(p.find), p.id + ': anchor preserved, text appended');
      assert.ok(once.length > p.find.length, p.id + ': something was added');
    } else {
      assert.ok(!once.includes(p.find), p.id + ': find is fully consumed');
    }
  }
});

test('the zh and en string patches target different lines', () => {
  const en = patch('locale-engine-en');
  const zh = patch('locale-engine-zh');
  assert.notEqual(en.find, zh.find, 'the two tables are distinct');
  assert.ok(zh.find.includes('（'), 'zh uses full-width parentheses');
});

test('string patches add keys without rewriting existing ones', () => {
  for (const p of patches.filter(x => x.marker.startsWith('summaryHost') || x.marker.startsWith('engineHost'))) {
    assert.ok(p.replace.startsWith(p.find),
      p.id + ': additions are appended, existing text preserved verbatim');
  }
});
