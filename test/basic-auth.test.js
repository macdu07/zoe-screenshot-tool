import test from 'node:test';
import assert from 'node:assert/strict';
import { hasValidBasicCredentials } from '../src/http/basic-auth.js';

function basic(username, password) {
  return `Basic ${btoa(`${username}:${password}`)}`;
}

test('optional basic authentication is disabled without complete credentials', () => {
  assert.equal(hasValidBasicCredentials(undefined, '', ''), true);
  assert.equal(hasValidBasicCredentials(undefined, 'admin', ''), true);
});

test('validates complete basic credentials', () => {
  assert.equal(hasValidBasicCredentials(basic('admin', 'secret'), 'admin', 'secret'), true);
  assert.equal(hasValidBasicCredentials(basic('admin', 'wrong'), 'admin', 'secret'), false);
  assert.equal(hasValidBasicCredentials(undefined, 'admin', 'secret'), false);
});
