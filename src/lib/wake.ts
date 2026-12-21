/** "Jarvis" and the ways speech recognition tends to mishear it. Shared by the app and the server. */
export const WAKE_WORD =
  /\b(?:hey\s+|ok\s+|okay\s+|hi\s+)?(?:jarvis|jarvi|javis|jervis|jarves|jarvish|jaarvis|jarwis|jaavis|travis)\b[\s,.!?:-]*/i;

/** "Jarvis, stop" and friends: just stop talking, don't ask the AI anything. */
export const STOP_WORDS =
  /^(?:stop|cancel|quiet|be quiet|shut up|enough|that'?s enough|never ?mind|nevermind|wait|hold on|pause|silence|ok stop|okay stop)(?:\s+(?:it|that|talking|please|now))*[\s.!]*$/i;
