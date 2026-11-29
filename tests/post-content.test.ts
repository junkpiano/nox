/**
 * A post's content: the words, then the image URL, and - when quoting - the
 * quoted post's reference, each on its own line. The web and phone composers
 * both write it this way.
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { postContent } from '../src/common/post-content.js';
import { quoteContent } from '../src/common/quote.js';
import type { NostrEvent } from '../types/nostr';

const quoted = {
  id: 'a'.repeat(64),
  pubkey: 'b'.repeat(64),
  created_at: 1,
  kind: 1,
  tags: [],
  content: 'original',
  sig: 'c'.repeat(128),
} as unknown as NostrEvent;

test('COMPOSE-5: words and an image', () => {
  assert.equal(
    postContent('hi', 'https://x/a.png', null),
    'hi\n\nhttps://x/a.png',
  );
});

test('COMPOSE-5: image only', () => {
  assert.equal(postContent('', 'https://x/a.png', null), 'https://x/a.png');
});

test('COMPOSE-5: words only', () => {
  assert.equal(postContent('hi', null, null), 'hi');
});

test('COMPOSE-5: with a quote', () => {
  assert.equal(
    postContent('hi', 'https://x/a.png', quoted),
    quoteContent(['hi', 'https://x/a.png'], quoted),
  );
});

test('COMPOSE-5: a quote with no words or image', () => {
  assert.equal(postContent('', null, quoted), quoteContent([''], quoted));
});
