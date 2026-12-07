/* Right to left, whatever the names are written in.

   WhatsApp sets each line's direction from its first letter. Every line here
   starts in Hebrew - until a garage names a part "Castrol 5W30" or a work "BMW
   service", and that line turns left to right, the bullet jumps to the far
   side and the price lands next to it. Inside a line the same rule bites again:
   a price after an English name is read as part of the English and is placed
   at the wrong end of it.

   RLM (U+200F) is an invisible letter that counts as Hebrew. One at the start
   of every line fixes the line's direction; one before each " - " that follows
   a name keeps the price on the left of it. A link is left bare - a line that
   is nothing but a URL is left to right by nature, and a mark glued to its
   front risks the chat app no longer seeing a link. */

/**
 * This file is not part of the public list in index.ts.
 * Only the builders of the messages to a customer use it.
 */

export const RLM = '‏';

function isLink(line: string): boolean {
  return /^https?:\/\//.test(line);
}

/** The lines as one text, each line marked as right to left. */
export function rtlLines(lines: string[]): string {
  return lines.map((line: string): string => (line && !isLink(line) ? RLM + line : line)).join('\n');
}
