import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Security Rules Structural & Dirty-Dozen Contract Verification Suite.
 * Verifies that every invariant in security_spec.md and firebase-blueprint.json
 * is explicitly enforced in firestore.rules / DRAFT_firestore.rules.
 */

const rulesPath = fs.existsSync(path.resolve('firestore.rules'))
  ? path.resolve('firestore.rules')
  : path.resolve('DRAFT_firestore.rules');
const blueprintPath = path.resolve('firebase-blueprint.json');

const rulesText = fs.readFileSync(rulesPath, 'utf8');
const blueprint = JSON.parse(fs.readFileSync(blueprintPath, 'utf8'));

test('Blueprint & rules synchronize all Phase 1 collections', () => {
  const expectedCollections = [
    '/users/{userId}',
    '/users/{userId}/inventory/{sku}',
    '/users/{userId}/drafts/{draftId}',
    '/users/{userId}/workOrders/{orderId}',
    '/users/{userId}/interactions/{interactionId}',
  ];
  for (const col of expectedCollections) {
    assert.ok(blueprint.firestore[col], `Missing blueprint path ${col}`);
  }
  assert.match(rulesText, /match \/users\/\{userId\}/);
  assert.match(rulesText, /match \/inventory\/\{sku\}/);
  assert.match(rulesText, /match \/drafts\/\{draftId\}/);
  assert.match(rulesText, /match \/workOrders\/\{orderId\}/);
  assert.match(rulesText, /match \/interactions\/\{interactionId\}/);
});

test('Dirty Dozen #1 & #2: Default-deny catch-all, owner isolation, and email_verified checks', () => {
  assert.match(rulesText, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);
  assert.doesNotMatch(rulesText, /allow read, write: if true;/);
  assert.match(rulesText, /request\.auth\.token\.email_verified == true/);
  assert.match(rulesText, /request\.auth\.uid == userId/);
});

test('Dirty Dozen #3, #4, #12: Strict key allowlists, isValidId, and maxLength bounds', () => {
  assert.match(rulesText, /function isValidId\(id\)/);
  assert.match(rulesText, /data\.keys\(\)\.hasAll/);
  assert.match(rulesText, /data\.keys\(\)\.hasOnly/);
  assert.match(rulesText, /data\.notes\.size\(\) <= 500/);
  assert.match(rulesText, /data\.transcriptSummary\.size\(\) <= 2000/);
});

test('Dirty Dozen #5, #6, #7: Negative stock guard, state progression, and terminal state locking', () => {
  assert.match(rulesText, /data\.quantity is int && data\.quantity >= 0 && data\.quantity <= 10000/);
  assert.match(rulesText, /existing\(\)\.status != 'Resolved'/);
  assert.match(rulesText, /existing\(\)\.status == 'Open'\s*&& incoming\(\)\.status == 'In Progress'/);
  assert.match(rulesText, /existing\(\)\.status == 'In Progress'\s*&& incoming\(\)\.status == 'Resolved'/);
  assert.match(rulesText, /existing\(\)\.status == 'pending_confirmation'/);
});

test('Dirty Dozen #8, #9, #10, #11: Temporal integrity, immutability, SKU existence/getAfter, and array bounds', () => {
  assert.match(rulesText, /incoming\(\)\.createdAt == request\.time/);
  assert.match(rulesText, /incoming\(\)\.updatedAt == request\.time/);
  assert.match(rulesText, /incoming\(\)\.createdAt == existing\(\)\.createdAt/);
  assert.match(rulesText, /exists\(\/databases\/\$\(database\)\/documents\/users\/\$\(userId\)\/inventory\/\$\(incoming\(\)\.partSku\)\)/);
  assert.match(rulesText, /getAfter\(\/databases\/\$\(database\)\/documents\/users\/\$\(userId\)\/inventory\/\$\(incoming\(\)\.partSku\)\)\.data\.quantity >= 0/);
  assert.match(rulesText, /data\.citations is list && data\.citations\.size\(\) <= 8/);
});
