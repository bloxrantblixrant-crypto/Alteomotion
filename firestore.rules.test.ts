import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const rulesContent = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
const blueprint = JSON.parse(
  fs.readFileSync(path.resolve(process.cwd(), 'firebase-blueprint.json'), 'utf8')
);

test('firestore.rules enforces Eight Pillars and covers every blueprint collection', () => {
  assert.match(rulesContent, /rules_version\s*=\s*'2';/);
  assert.match(rulesContent, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;/);
  assert.match(rulesContent, /function isValidId\(id\)/);
  assert.match(rulesContent, /function isVerifiedUser\(\)/);
  assert.match(rulesContent, /request\.auth\.token\.email_verified == true/);
  assert.match(rulesContent, /isValidLibraryItem\(incoming\(\), itemId, true\)/);
  assert.match(rulesContent, /isValidLibraryItem\(incoming\(\), itemId, false\)/);
  assert.match(rulesContent, /affectedKeys\(\)\.hasOnly\(/);
  assert.match(rulesContent, /existsAfter\(/);
  assert.match(rulesContent, /getAfter\(/);
  assert.match(rulesContent, /incoming\(\)\.createdAt == request\.time/);
  assert.match(rulesContent, /incoming\(\)\.updatedAt == request\.time/);
  assert.match(rulesContent, /function isValidUsername\(name\)/);
  assert.match(rulesContent, /function isValidUsernameClaim\(data, handle\)/);

  for (const colPath of Object.keys(blueprint.firestore)) {
    const leaf = colPath.split('/').pop()?.replace(/[{}]/g, '') || '';
    assert.ok(leaf.length > 0 && rulesContent.includes(leaf), `Missing match block for ${colPath}`);
  }

  // 45MB Library Upload Capacity Limits match library.ts chunking
  assert.match(rulesContent, /data\.chunkCount <= 135/);
  assert.match(rulesContent, /data\.index < 135/);
  assert.match(rulesContent, /data\.thumbnailDataUrl\.size\(\) <= 350000/);
  assert.match(rulesContent, /data\.data\.size\(\) <= 550000/);
});
