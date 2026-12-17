import { describe, expect, it } from 'vitest';
import { recordingNoticeEnd, saysRecordingNotice } from '../../src/lib/recordingNotice.js';

describe('saysRecordingNotice: only a line telling them this call is recorded counts', () => {
  it.each([
    "Hi, I'm an AI assistant calling on behalf of Steve. This call is recorded.",
    "Hi, I'm Steve's AI assistant; this call is being recorded.",
    'Just so you know, this call may be recorded.',
    "Heads up, the call's being recorded.",
    'Our calls are always recorded.',
    "I'm an AI, and you're on a recorded line.",
    "I'm recording this call for Steve.",
    'No problem. This call is recorded.',
  ])('yes: %s', (line) => expect(saysRecordingNotice(line)).toBe(true));

  it.each([
    "No, this call isn't recorded.",
    'No, this call isn’t being recorded.',
    'This call is not recorded.',
    "We're not recording this call.",
    'This call will never be recorded.',
    'Nobody is recording this call.',
    'Is this call recorded?',
    'Would you mind if this call is recorded?',
    'Our last call was recorded.',
    "Got it, I've recorded that.",
    "I'll record that and call you back.",
    'We recorded a lot of rain this week.',
    "I'm calling about Banjo's vaccination record.",
    "Hi, I'm an AI assistant calling on behalf of Steve.",
    '',
  ])('no: %s', (line) => expect(saysRecordingNotice(line)).toBe(false));

  it('gives where the notice itself ends, not an earlier or later mention of a record', () => {
    const line = "I'm calling about Banjo's record. This call is recorded. Can you check the record?";
    expect(line.slice(0, recordingNoticeEnd(line))).toBe("I'm calling about Banjo's record. This call is recorded.");
  });
});
