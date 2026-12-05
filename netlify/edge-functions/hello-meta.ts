// Link previews for /hello/<token>. A messaging app's preview bot (iMessage, WhatsApp, Slack, ...) never runs the
// SPA's JavaScript, so it only sees the static tags in the shell. This rewrites them, per request, to the friend's
// name and who made the card, from the same public endpoint the page itself calls.
//
// The link is a secret: every HTML response for a token-shaped path, whatever the method and the origin's status,
// is noindex and never held by a shared cache. Any failure (invalid, expired, claimed, rate limited, API down, an
// answer that cannot be read) hands back the untouched shell, so the page shows the right state itself. The phone
// number is never read (see lib/helloMeta.ts).
import type { Context } from "https://edge.netlify.com";
import { setMeta, setTitle } from "./lib/cardMetaHtml.ts";
import { withNoindex, applyIndexDecision } from "./lib/cardIndexing.ts";
import { helloMeta, isHelloToken } from "./lib/helloMeta.ts";
import { asWholePageRequest } from "./lib/wholePageRequest.ts";

const API_URL = Deno.env.get("VITE_API_URL") ?? "https://api.digitalqrcard.com";
// Same unmeasured starting value as card-meta.ts: a slow API delays the page for a real visitor too.
const FETCH_TIMEOUT_MS = 1500;
const DEFAULT_IMAGE = "https://www.digitalqrcard.com/og-default.png";

/**
 * The headers for anything served for a secret link: noindex, no shared caching, and no etag that would let a cache
 * revalidate it. The address is the secret, so the origin's own caching headers are not trusted on any path.
 */
const secretLinkHeaders = (source: Headers): Headers => {
  const headers = new Headers(source);
  headers.delete("etag");
  headers.set("cache-control", "private, no-store");
  applyIndexDecision(headers, false);
  return headers;
};

// Statuses that cannot carry a body, which a Response refuses to be built with.
const BODYLESS_STATUSES = new Set([204, 205, 304]);

/** The origin's response as it is, body and status, with the secret-link headers in place of its own. */
const secretResponse = (response: Response): Response =>
  new Response(BODYLESS_STATUSES.has(response.status) ? null : response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: secretLinkHeaders(response.headers),
  });

export default async (request: Request, context: Context) => {
  const { pathname } = new URL(request.url);
  const token = pathname.match(/^\/hello\/([^/]+)\/?$/)?.[1];
  const isSecret = token !== undefined && isHelloToken(token);
  const isLinkRead = isSecret && request.method === "GET";

  const response = await context.next(
    isLinkRead ? asWholePageRequest(request) : undefined,
  );
  const isHtml = (response.headers.get("content-type") ?? "").includes(
    "text/html",
  );
  if (!isLinkRead || response.status !== 200 || !isHtml) {
    if (!isHtml) return response;
    // A HEAD request, or an answer from the origin that is not a 200 (a 404, a 206): still a page at a secret
    // address, so still held back from caches and search.
    return isSecret ? secretResponse(response) : withNoindex(response);
  }

  // Cloned before the body is read, so a failed read still has a response to hand back (as card-meta.ts does).
  const fallback = response.clone();
  try {
    const headers = secretLinkHeaders(response.headers);
    // The body is about to change, so the origin's length no longer describes it.
    headers.delete("content-length");
    const shell = await response.text();
    const done = (body: string) =>
      new Response(body, { status: response.status, headers });

    const api = await fetch(
      `${API_URL}/gifted-cards/preview/${encodeURIComponent(token)}`,
      { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) },
    );
    if (!api.ok) return done(shell);

    const meta = helloMeta(await api.json());
    if (!meta) return done(shell);

    let html = setTitle(shell, meta.title);
    html = setMeta(html, "property", "og:title", meta.title);
    html = setMeta(html, "property", "og:description", meta.description);
    html = setMeta(html, "property", "og:image", DEFAULT_IMAGE);
    html = setMeta(html, "name", "twitter:title", meta.title);
    html = setMeta(html, "name", "twitter:description", meta.description);
    html = setMeta(html, "name", "twitter:image", DEFAULT_IMAGE);
    html = setMeta(html, "name", "description", meta.description);
    return done(html);
  } catch {
    // The body is the origin's, unread, so its length still holds; everything about caching is replaced.
    return new Response(fallback.body, {
      status: fallback.status,
      statusText: fallback.statusText,
      headers: secretLinkHeaders(fallback.headers),
    });
  }
};

export const config = { path: "/hello/*" };
