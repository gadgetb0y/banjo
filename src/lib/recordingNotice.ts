/** Ways of saying that a call is recorded, or is being recorded right now. */
const NOTICES = [
  // "this call is (being) recorded", "the call's recorded", "our calls may be recorded"
  /\b(?:call|line|conversation)s?(?:['’]s)?\s+(?:(?:is|are|may|will|can|might|be|being|also|now|always|all)\s+)*(?:recorded|recording)\b/i,
  // "you're on a recorded line", "this is a recorded call"
  /\brecorded\s+(?:phone\s+)?(?:line|call)\b/i,
  // "I'm recording this call", "we record all calls"
  /\b(?:I|we|be|am|are|I['’]m|we['’]re)\s+record(?:ing)?\s+(?:this|the|our|all|these)\s+(?:phone\s+)?(?:call|line|conversation)s?\b/i,
];

/** Turns any of those into something else: a denial, a condition, or another call. */
const NOT_A_NOTICE = /\b(?:not|never|no|nobody|none|cannot|without|stop|stopped|if|unless|until|whether|was|were|last|previous|earlier)\b|n['’]t\b/i;

/**
 * Where in `text` the sentence telling the other party that this call is
 * recorded ends, or undefined if none does. The last one, if there are more.
 *
 * Recording starts on this (session/callSession.ts), so it must not take any
 * line with "recorded" in it for the notice: "No, this call isn't recorded"
 * once started one. A notice worded in a way this misses only means the call
 * isn't recorded.
 */
export function recordingNoticeEnd(text: string): number | undefined {
  let end: number | undefined;
  for (const match of text.matchAll(/[^.!?]+[.!?]*/g)) {
    const sentence = match[0];
    if (sentence.includes('?') || NOT_A_NOTICE.test(sentence)) continue;
    if (NOTICES.some((notice) => notice.test(sentence))) end = match.index + sentence.length;
  }
  return end;
}

export function saysRecordingNotice(text: string): boolean {
  return recordingNoticeEnd(text) !== undefined;
}
