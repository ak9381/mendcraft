import { describe, expect, it } from 'vitest';
import { promiseGuard, CHAT_CANT_ACT_OUTSIDE } from '../../src/canvas/openEndedAsk';

describe('chat never offers what the app cannot do', () => {
  it.each([
    "I'm sorry, but I can't make phone calls. Can I help you find her contact information?",
    'I can’t call anyone. Would you like me to send her a message instead?',
    'Phone calls are beyond me, but I could help you text her.',
    'Should I remind you to call her later?',
  ])('replaced: %s', (reply) => {
    expect(promiseGuard(reply, 'can you call my daughter')).toEqual({ reply: CHAT_CANT_ACT_OUTSIDE, replaced: true });
  });
  it.each([
    "I'm sorry, but I can't make phone calls.",
    'A gimbal is a stand that keeps a phone steady.',
    'Can I ask what room it is for?',
    'Would you like me to explain how the review works?',
    'You can find the lamp on Board 1.',
  ])('kept: %s', (reply) => {
    expect(promiseGuard(reply, 'hello').replaced).toBe(false);
  });
});
