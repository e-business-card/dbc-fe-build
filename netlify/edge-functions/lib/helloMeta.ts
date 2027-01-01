// What a link preview says for /hello/<token>, a card an admin made for a friend. Pure, so Vitest (Node) can run it
// and the Deno edge runtime imports it the same way it imports cardMetaHtml.ts.
//
// The preview carries the card's name and the owner's first name, nothing else. The phone number is in the same
// API answer and is deliberately never read here: a link preview is shown to anyone the link is pasted in front of.

// The backend's TOKEN_SHAPE, in services/giftedCardService.js of the backend repo: a 24-hex id, a dot, a 32-hex
// signature, lowercase only. Copied exactly, and not loosened to "something with a dot", for this reason: the
// backend's failed-lookup limiter counts every 404 and 410 per request address, and a call from this function comes
// from Netlify's address, not the visitor's. A crawler or a scanner fetching junk such as /hello/index.html would
// otherwise spend one budget shared by every friend's preview, and real previews would fall back to the generic
// card. Anything not of this shape is never looked up. Keep it in step with the backend's regex.
const HELLO_TOKEN = /^[0-9a-f]{24}\.[0-9a-f]{32}$/;

export const isHelloToken = (value: string): boolean => HELLO_TOKEN.test(value);

// A name past this is not one the API would have accepted (it refuses over 100), so it is not trusted as a title.
const NAME_MAX = 100;
// The owner's first name goes in a sentence under the title, where a very long one would crowd out the rest.
// Counted in code points so an emoji or a character outside the basic plane is not cut in half.
const OWNER_FIRST_NAME_MAX = 50;

export interface HelloMeta {
  title: string;
  description: string;
}

const text = (value: unknown): string =>
  typeof value === "string" ? value.trim() : "";

// Characters that draw nothing but are letters or symbols, so the categories below do not cover them: the Hangul
// fillers (U+115F, U+1160, U+3164, U+FFA0) and the blank braille pattern (U+2800). Built from code points because
// invisible characters typed into the source would be invisible to the next reader.
const BLANK_LOOKALIKES = String.fromCharCode(
  0x115f,
  0x1160,
  0x3164,
  0xffa0,
  0x2800,
);
// Something a person can see: not only spaces, control or formatting characters, marks with no base letter, lone
// surrogate halves (which draw nothing), or the blank look-alikes above.
const NOT_BLANK = new RegExp(
  `[^\\p{Cc}\\p{Cf}\\p{Cs}\\p{Z}\\p{M}\\s${BLANK_LOOKALIKES}]`,
  "u",
);
const hasVisible = (value: string): boolean => NOT_BLANK.test(value);

// Formatting characters such as the bidirectional overrides (U+202E and its kind) can turn the sentence they sit in
// around, so they are removed from the name that goes into it. The two joiners stay: some scripts, Persian among
// them, spell a name with them.
const ZERO_WIDTH_NON_JOINER = String.fromCharCode(0x200c);
const ZERO_WIDTH_JOINER = String.fromCharCode(0x200d);
const FORMAT_EXCEPT_JOINERS = new RegExp(
  `(?![${ZERO_WIDTH_NON_JOINER}${ZERO_WIDTH_JOINER}])\\p{Cf}`,
  "gu",
);

// With the u flag \p{Cs} matches only a surrogate half that has no partner, never a pair that makes one character.
const LONE_SURROGATE = /\p{Cs}/gu;

/** A name as it goes into a sentence or a title: no direction overrides or other formatting, no lone surrogates. */
const clean = (value: string): string =>
  value.replace(FORMAT_EXCEPT_JOINERS, "").replace(LONE_SURROGATE, "");

/** The title and description for a preview answer, or null when it has no usable name. */
export function helloMeta(preview: unknown): HelloMeta | null {
  if (typeof preview !== "object" || preview === null) return null;
  const { card, ownerName } = preview as {
    card?: { name?: unknown };
    ownerName?: unknown;
  };
  // Cleaned like the owner's name: the API refuses these characters today, and this keeps a change there from
  // putting a direction override in a title.
  const name = clean(text(card?.name));
  if (!hasVisible(name) || name.length > NAME_MAX) return null;
  // The first word with something visible in it, so a stray invisible character before the name does not
  // swallow it.
  const first = text(ownerName).split(/\s+/).find(hasVisible) ?? "";
  const owner = Array.from(clean(first))
    .slice(0, OWNER_FIRST_NAME_MAX)
    .join("");
  return {
    title: `${name}, your digital card is ready`,
    description: owner
      ? `${owner} made this for you.`
      : "Someone made this for you.",
  };
}
