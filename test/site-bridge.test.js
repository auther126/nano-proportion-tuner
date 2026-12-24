import test from 'node:test';
import assert from 'node:assert/strict';
import { SITE_PROFILES, detectSiteProfile } from '../src/content/gemini-bridge.js';

test('detectSiteProfile resolves Gemini and ChatGPT hostnames accurately', () => {
  assert.equal(detectSiteProfile('gemini.google.com').id, 'gemini');
  assert.equal(detectSiteProfile('gemini.google.com').displayName, 'Gemini');

  assert.equal(detectSiteProfile('chatgpt.com').id, 'chatgpt');
  assert.equal(detectSiteProfile('chatgpt.com').displayName, 'ChatGPT');

  assert.equal(detectSiteProfile('chat.openai.com').id, 'chatgpt');
});

test('detectSiteProfile honors explicit profile override for sandbox testing', () => {
  assert.equal(detectSiteProfile('127.0.0.1', 'chatgpt').id, 'chatgpt');
  assert.equal(detectSiteProfile('127.0.0.1', 'gemini').id, 'gemini');
});

test('ChatGPT profile prioritizes ProseMirror prompt-textarea and includes blob thumbnail selectors', () => {
  const gpt = SITE_PROFILES.chatgpt;
  assert.ok(gpt.composerSelectors.some((s) => s.includes('#prompt-textarea')));
  assert.ok(gpt.composerSelectors.some((s) => s.includes('ProseMirror')));
  assert.ok(gpt.attachmentSelectors.some((s) => s.includes('blob:')));
  assert.ok(gpt.attachmentSelectors.some((s) => s.includes('Remove')));
  assert.deepEqual(gpt.injectionOrder, ['paste', 'fileInput', 'drop']);
});
