// A link-preview crawler asks for a slice of the page: Meta's (Facebook, Messenger, Instagram, and WhatsApp, which
// uses the same scraper) sends a Range header, and Netlify answers it 206 with a slice of the static shell. The
// card-meta rewrite only acts on a 200, so the crawler was handed the generic home tags with the status it asked for,
// and the preview showed the home page. A rewritten page has no byte offsets that mean anything, so the crawler is
// given the whole page instead of a partial one.
//
// Conditional headers go too: a 304 has no body to rewrite, and the rewritten response carries no etag to match.
// Lives in lib/ so the edge bundler does not register it as a function, and so Vitest (Node) can import it.

const PARTIAL_OR_CONDITIONAL_HEADERS = [
  "range",
  "if-range",
  "if-none-match",
  "if-modified-since",
];

/** The same request without the headers that make the origin answer with a slice or an empty 304. */
export function asWholePageRequest(request: Request): Request {
  const headers = new Headers(request.headers);
  for (const name of PARTIAL_OR_CONDITIONAL_HEADERS) headers.delete(name);
  return new Request(request, { headers });
}
