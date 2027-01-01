// A link-preview bot (iMessage, WhatsApp, Slack, ...) never runs the SPA's
// JS, so it only ever sees the static tags baked into the shell HTML by
// public/_redirects (see scripts/prerender.js and the fix in
// fix/card-link-shows-homepage). Those tags are generic "Digital QR Card"
// branding, not the card being shared. This rewrites them, per request, to
// the real card's name/title/photo by calling the same public endpoint the
// SPA itself calls client-side.
//
// Runs for every request to a single-segment /c/:id, not just bots, since
// Apple does not publish a distinguishing user agent for the iMessage
// preview fetcher. Any failure (card not found, archived, API timeout,
// unexpected shape) falls through to the untouched shell response — this
// must never be the reason a real visitor's card page fails to load.
import type { Context } from "https://edge.netlify.com";
// Netlify's edge-bundler registers every top-level .ts/.js file under
// netlify/edge-functions/ as its own function (no default export required).
// These helpers live one level down in lib/ so the bundler skips them, and
// so a Vitest-only test file (which imports "vitest" — unresolvable by Deno)
// never gets picked up as a deployable function either.
import { setMeta, setTitle } from "./lib/cardMetaHtml.ts";
import {
  CardStatus,
  applyIndexDecision,
  injectIndexDecisionMeta,
  isSearchIndexable,
  withNoindex,
} from "./lib/cardIndexing.ts";
import { asWholePageRequest } from "./lib/wholePageRequest.ts";

const API_URL = Deno.env.get("VITE_API_URL") ?? "https://api.digitalqrcard.com";
// This runs on every real visitor's card load, not just bots, so a slow API
// directly delays their page. 1.5s is an unmeasured starting value, not a
// derived one — tighten it once real p99 latency for GET /cards/:id is known.
const FETCH_TIMEOUT_MS = 1500;
const DEFAULT_IMAGE = "https://www.digitalqrcard.com/og-default.png";

interface PublicCard {
  name?: string;
  title?: string;
  org?: string;
  photoUrl?: string;
  cardStatus?: string;
  // Read only through isSearchIndexable(), which treats anything but a literal true as off.
  searchIndexable?: boolean;
}

export default async (request: Request, context: Context) => {
  // Single path segment only: /c/:id, never /c/:id/manifest.webmanifest or
  // /c/:id/icon-192.png, which _redirects proxies straight to the API and
  // which never reach here as HTML anyway (the content-type guard below is
  // the actual backstop).
  const { pathname } = new URL(request.url);
  const match = pathname.match(/^\/c\/([^/]+)\/?$/);

  // A card page is always asked for whole: a crawler's Range request would come back 206 and skip the rewrite below,
  // so Facebook, Messenger and WhatsApp previews showed the home page. See lib/wholePageRequest.ts.
  const isCardRead = match !== null && request.method === "GET";
  const response = await context.next(
    isCardRead ? asWholePageRequest(request) : undefined,
  );
  const contentType = response.headers.get("content-type") ?? "";

  // Nothing to rewrite: hand back the untouched response exactly as
  // context.next() produced it, body and headers (content-length, etag)
  // included. No reason to read the body at all on these paths. The status
  // check also matters on its own: Response bodies are illegal on 204/205/304
  // (a conditional GET revalidation), and `done()` below would throw trying
  // to construct one — this keeps any such response on the untouched path,
  // never passed to `done()`.
  const isHtml = contentType.includes("text/html");
  if (
    request.method !== "GET" ||
    response.status !== 200 ||
    !match ||
    !isHtml
  ) {
    // An HTML page this function does not decide (a deeper /c/ path, an error
    // page, a HEAD request) is noindex too, set here rather than assumed from
    // the static header. Anything that is not HTML (icons, the manifest) is
    // handed back untouched.
    return isHtml ? withNoindex(response) : response;
  }

  // Cloned BEFORE the body is read: response.text() below can throw (e.g. a
  // network blip while streaming the origin body — this runs on every real
  // visitor's GET of a card page, not a rare path). The clone shares the
  // same underlying stream, so it can't manufacture bytes a genuinely broken
  // transfer never delivered — but we hand it back unread in the catch below
  // rather than reading it ourselves, so OUR code exits cleanly instead of
  // throwing an unhandled error out of the function (what Netlify reports as
  // "edge function invocation failed"). Any residual stream failure then
  // surfaces as an ordinary truncated response while Netlify serves it, not
  // as a crashed invocation.
  const fallback = response.clone();

  try {
    // content-length and etag describe the ORIGINAL body. A rewritten body
    // must not ship a stale length/etag, so this header set drops both.
    const headers = new Headers(response.headers);
    headers.delete("content-length");
    headers.delete("etag");
    // Fail closed: every outcome below is noindex until the card payload
    // proves the owner opted in. See lib/cardIndexing.ts.
    applyIndexDecision(headers, false);
    const done = (body: string, status = response.status) =>
      new Response(body, { status, headers });

    const shellHtml = await response.text();

    const cardRes = await fetch(
      `${API_URL}/cards/${encodeURIComponent(match[1])}`,
      { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) },
    );
    if (!cardRes.ok) {
      return done(shellHtml);
    }

    const card = (await cardRes.json()) as PublicCard;
    if (!card.name || card.cardStatus === CardStatus.Archive) {
      return done(shellHtml);
    }

    const title = card.title
      ? `${card.name}, ${card.title}${card.org ? ` at ${card.org}` : ""} — Digital QR Card`
      : `${card.name} — Digital QR Card`;
    const description = `View ${card.name}'s digital business card. One tap saves their contact info.`;
    const image =
      typeof card.photoUrl === "string" && card.photoUrl.startsWith("https://")
        ? card.photoUrl
        : DEFAULT_IMAGE;

    let html = setTitle(shellHtml, title);
    html = setMeta(html, "property", "og:title", title);
    html = setMeta(html, "property", "og:description", description);
    html = setMeta(html, "property", "og:image", image);
    html = setMeta(html, "name", "twitter:title", title);
    html = setMeta(html, "name", "twitter:description", description);
    html = setMeta(html, "name", "twitter:image", image);
    html = setMeta(html, "name", "description", description);

    // The one place the noindex header is lifted, and the page is told so its
    // own robots tag can match (see src/components/seo/CardRobots.tsx).
    if (isSearchIndexable(card)) {
      applyIndexDecision(headers, true);
      html = injectIndexDecisionMeta(html, match[1]);
    }

    return done(html);
  } catch {
    // Every failure here (a timeout included) is noindex, and says so itself
    // rather than leaning on the static header in public/_headers: the clone's
    // headers get noindex set explicitly. A transient API failure therefore
    // serves an opted-in card as noindex for that one request, which is the
    // price of failing closed. Returns the clone's body unread, never shellHtml
    // (which may never have been assigned if response.text() itself is what
    // threw) and never the already-disturbed `response`. This stops our own
    // code from throwing; it is not a guarantee the origin's bytes were
    // recoverable if the underlying transfer genuinely broke mid-stream, see
    // the comment where `fallback` is created.
    return withNoindex(fallback);
  }
};

export const config = { path: "/c/*" };
