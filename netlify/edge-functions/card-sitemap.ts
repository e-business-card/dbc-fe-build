// Serves /sitemap-cards.xml: the cards whose owners opted in to appear in
// Google. It is read live from the public API on every request, not baked in at
// build time, so a card an owner switches off drops out of the next fetch
// instead of waiting for the next scheduled build.
//
// Fail closed: a slow or failing API, or an unexpected shape, serves an empty
// urlset, never a stale or partial list. Whether a listed card is actually
// indexable is decided separately, per request, in card-meta.ts.
import { buildCardSitemap, emptyCardSitemap } from "./lib/cardSitemap.ts";

const API_URL = Deno.env.get("VITE_API_URL") ?? "https://api.digitalqrcard.com";
// Unmeasured starting value, same as card-meta.ts; crawlers wait longer than visitors.
const FETCH_TIMEOUT_MS = 5000;

// Cached at Netlify's edge for five minutes (this needs cache: "manual" in the config below), so a crawler or anyone
// else fetching the URL in a loop reaches the API at most once per window. Five minutes is also the longest a card
// switched off can still be listed here.
const XML_HEADERS = {
  "content-type": "application/xml; charset=utf-8",
  "cache-control": "public, max-age=0, s-maxage=300",
};

export default async (request: Request) => {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed", { status: 405 });
  }
  // The edge cache keys on the whole URL, so a changing query string would reach the API every time. The file has no
  // use for one.
  if (new URL(request.url).search !== "") {
    return new Response("Not found", { status: 404 });
  }
  try {
    const res = await fetch(`${API_URL}/sitemap/cards`, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`sitemap api ${res.status}`);
    return new Response(buildCardSitemap(await res.json()), {
      headers: XML_HEADERS,
    });
  } catch (error) {
    console.error("card sitemap unavailable, serving it empty:", error);
    return new Response(emptyCardSitemap(), {
      headers: { ...XML_HEADERS, "cache-control": "no-store" },
    });
  }
};

export const config = { path: "/sitemap-cards.xml", cache: "manual" };
