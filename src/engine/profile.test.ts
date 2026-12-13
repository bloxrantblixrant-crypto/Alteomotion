import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getInitials,
  MAX_DISPLAY_NAME_LENGTH,
  normalizeUsername,
  resolveProfileAvatarSrc,
  suggestDefaultUsername,
  validateProfileInput,
} from './profile';

test('normalizeUsername strips @, lowercases, and trims whitespace', () => {
  assert.equal(normalizeUsername('  @Luke.FFX  '), 'luke.ffx');
  assert.equal(normalizeUsername('@@creator_01'), 'creator_01');
});

test('validateProfileInput enforces displayName and username blueprint rules', () => {
  const valid = validateProfileInput({
    displayName: '  Luke VFX  ',
    username: '@Luke.FFX',
  });
  assert.deepEqual(valid, {
    ok: true,
    displayName: 'Luke VFX',
    username: 'luke.ffx',
  });

  const emptyName = validateProfileInput({ displayName: '   ', username: 'luke' });
  assert.equal(emptyName.ok, false);

  const longName = validateProfileInput({
    displayName: 'A'.repeat(MAX_DISPLAY_NAME_LENGTH + 1),
    username: 'luke',
  });
  assert.equal(longName.ok, false);

  const shortHandle = validateProfileInput({ displayName: 'Luke', username: 'ab' });
  assert.equal(shortHandle.ok, false);

  const badChars = validateProfileInput({ displayName: 'Luke', username: 'luke vfx!' });
  assert.equal(badChars.ok, false);
});

test('suggestDefaultUsername, getInitials, and resolveProfileAvatarSrc return clean defaults', () => {
  const suggested = suggestDefaultUsername('Luke Cobaj', 'alteocobaj@gmail.com', 'uid123');
  assert.equal(suggested, 'luke.cobaj');

  assert.equal(getInitials('Luke VFX', 'alteo@alteo.app'), 'LV');
  assert.equal(getInitials('', 'alteo@alteo.app'), 'AL');

  assert.equal(
    resolveProfileAvatarSrc(
      { avatarDataUrl: 'data:image/jpeg;base64,abc', avatarUrl: 'https://x.com/a.jpg' },
      { photoURL: 'https://google.com/b.jpg' }
    ),
    'data:image/jpeg;base64,abc'
  );
  assert.equal(
    resolveProfileAvatarSrc({ avatarUrl: 'https://x.com/a.jpg' }, { photoURL: 'https://g/b.jpg' }),
    'https://x.com/a.jpg'
  );
  assert.equal(resolveProfileAvatarSrc(null, { photoURL: 'https://g/b.jpg' }), 'https://g/b.jpg');
  assert.equal(resolveProfileAvatarSrc(null, null), null);
});
