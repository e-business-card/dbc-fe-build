// Per-card search indexing decision for netlify/edge-functions/card-meta.ts.
//
// Pure helpers, split out so Vitest (Node) can run them; the Deno edge runtime
// imports them the same way it imports cardMetaHtml.ts.
//
// The rule is fail closed. A card page is noindex unless the public card
// payload says, as the literal boolean true, that its owner opted in. A failed
// fetch, a timeout, a missing flag, a string "true" and an archived card all
// end up noindex, because the only code path that removes the header is
// applyIndexDecision(headers, true).
//
// Why the header is removed here instead of the /c/* rule being dropped from
// public/_headers: the static rule stays as the floor. If this function does
// not run, throws, or is bypassed, Netlify still serves X-Robots-Tag: noindex.
// Only a successful, positive decision made at the edge can lift it.
//
// Trade-off, stated so nobody "fixes" it blindly: a slow or failing API during
// a crawler's fetch serves that one response as noindex, and a crawler that
// sees noindex can drop the page until it next crawls it indexable. Failing
// open instead would risk indexing a card whose flag could not be read.
//
// Sequencing, do not skip: this function must be live in production before
// any owner can switch the opt-in on (the owner switch ships in a later PR and
// the backend flag defaults to false), so no card is ever opted in while the
// static header is the only decision maker.

export const ROBOTS_HEADER = "x-robots-tag";
export const NOINDEX_VALUE = "noindex";

// Name of the <meta> the edge injects so the page's JavaScript can tell which
// decision the HTTP layer made. The page only emits an indexable robots tag
// when this meta says "index" for the same card, so the header and the HTML
// cannot disagree. src/utils/cardSearch.ts holds the same string; a test
// pins the two together.
export const DECISION_META_NAME = "dqc-card-index";

// What the meta's content says when the header was lifted. Held beside the page's copy in src/utils/cardSearch.ts,
// and a test keeps the two equal.
export const INDEX_DECISION = "index";

// The two card states the public payload uses. Only a live card can be listed.
export const CardStatus = { Live: "live", Archive: "archive" } as const;

export function isSearchIndexable(card: unknown): boolean {
  if (typeof card !== "object" || card === null) return false;
  const { searchIndexable, cardStatus, name } = card as Record<string, unknown>;
  return (
    searchIndexable === true &&
    cardStatus === CardStatus.Live &&
    typeof name === "string" &&
    name.trim() !== ""
  );
}

export function applyIndexDecision(headers: Headers, indexable: boolean) {
  if (indexable) {
    headers.delete(ROBOTS_HEADER);
  } else {
    headers.set(ROBOTS_HEADER, NOINDEX_VALUE);
  }
}

// Statuses that cannot carry a body, which a Response refuses to be built with.
const BODYLESS_STATUSES = new Set([204, 205, 304]);

/** The same response with noindex set on a copy of its headers, body and status untouched. */
export function withNoindex(response: Response): Response {
  const headers = new Headers(response.headers);
  applyIndexDecision(headers, false);
  return new Response(
    BODYLESS_STATUSES.has(response.status) ? null : response.body,
    {
      status: response.status,
      statusText: response.statusText,
      headers,
    },
  );
}

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// Adds the decision meta to the shell's <head>. Returns the HTML unchanged when
// there is no </head> to put it in, which leaves the page without the meta and
// therefore noindex in the browser.
export function injectIndexDecisionMeta(html: string, cardId: string): string {
  const tag = `<meta name="${DECISION_META_NAME}" content="${INDEX_DECISION}" data-card="${escapeAttr(cardId)}" />`;
  return html.includes("</head>")
    ? html.replace("</head>", () => `${tag}</head>`)
    : html;
}
