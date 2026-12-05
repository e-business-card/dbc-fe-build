// @vitest-environment node
// Drives the real card-meta edge handler, so these assert the response headers a crawler would get, not a helper.
// Lives in lib/ because every top-level file under netlify/edge-functions/ is deployed as a function.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DECISION_META_NAME } from "./cardIndexing";

const SHELL = `<!doctype html><html><head>
<meta name="description" content="generic" />
<title>Digital QR Card</title>
</head><body><div id="root"></div></body></html>`;

// What Netlify hands the function from context.next(): the static shell with the header from public/_headers.
const staticShell = (withStaticHeader = true) =>
  new Response(SHELL, {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      ...(withStaticHeader ? { "x-robots-tag": "noindex" } : {}),
    },
  });

type Handler = (
  request: Request,
  context: { next: () => Promise<Response> },
) => Promise<Response>;
let handler: Handler;

beforeAll(async () => {
  vi.stubGlobal("Deno", { env: { get: () => undefined } });
  handler = (await import("../card-meta")).default as unknown as Handler;
});

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
const card = (over: Record<string, unknown> = {}) => ({
  name: "Synthetic Owner",
  title: "Engineer",
  org: "Example Co",
  cardStatus: "live",
  ...over,
});
const apiReturns = (body: unknown, status = 200) =>
  fetchMock.mockResolvedValue(new Response(JSON.stringify(body), { status }));

const request = (path = "/c/synthetic-owner") =>
  new Request(`https://www.example.test${path}`);
const run = async (path?: string, withStaticHeader = true) => {
  const res = await handler(request(path), {
    next: async () => staticShell(withStaticHeader),
  });
  return { res, html: await res.text() };
};

describe("card-meta edge handler: per-card indexing decision", () => {
  it("serves noindex when the flag is off", async () => {
    apiReturns(card({ searchIndexable: false }));
    const { res, html } = await run();
    expect(res.headers.get("x-robots-tag")).toBe("noindex");
    expect(html).not.toContain(DECISION_META_NAME);
  });

  it.each([
    ["absent", {}],
    ["the string true", { searchIndexable: "true" }],
    ["the number 1", { searchIndexable: 1 }],
    ["null", { searchIndexable: null }],
  ])("serves noindex when the flag is %s", async (_label, flag) => {
    apiReturns(card(flag));
    const { res, html } = await run();
    expect(res.headers.get("x-robots-tag")).toBe("noindex");
    expect(html).not.toContain(DECISION_META_NAME);
  });

  it("serves noindex for an archived card even if the flag is on", async () => {
    apiReturns(card({ searchIndexable: true, cardStatus: "archive" }));
    expect((await run()).res.headers.get("x-robots-tag")).toBe("noindex");
  });

  it("lifts the header and tells the page so, only when the flag is true", async () => {
    apiReturns(card({ searchIndexable: true }));
    const { res, html } = await run();
    expect(res.headers.has("x-robots-tag")).toBe(false);
    expect(html).toContain(
      `<meta name="${DECISION_META_NAME}" content="index" data-card="synthetic-owner" />`,
    );
  });

  it("still rewrites the share-preview title for a card that stays noindex", async () => {
    apiReturns(card({ searchIndexable: false }));
    expect((await run()).html).toContain(
      "<title>Synthetic Owner, Engineer at Example Co",
    );
  });

  describe("fails closed", () => {
    it("on a 500 from the API", async () => {
      apiReturns({ error: "boom" }, 500);
      expect((await run()).res.headers.get("x-robots-tag")).toBe("noindex");
    });

    it("on a 404 from the API", async () => {
      apiReturns({}, 404);
      expect((await run()).res.headers.get("x-robots-tag")).toBe("noindex");
    });

    it("when the fetch times out or the network fails", async () => {
      fetchMock.mockRejectedValue(
        new DOMException("timed out", "TimeoutError"),
      );
      const { res, html } = await run();
      expect(res.headers.get("x-robots-tag")).toBe("noindex");
      expect(html).not.toContain(DECISION_META_NAME);
    });

    it("when the API returns something that is not JSON", async () => {
      fetchMock.mockResolvedValue(
        new Response("<html>gateway error</html>", { status: 200 }),
      );
      expect((await run()).res.headers.get("x-robots-tag")).toBe("noindex");
    });

    it("when the payload is null", async () => {
      apiReturns(null);
      expect((await run()).res.headers.get("x-robots-tag")).toBe("noindex");
    });
  });

  // The static rule in public/_headers is the floor, but these paths must not depend on it: a response that reached
  // the function without it is still noindex unless the card proved it opted in.
  describe("does not lean on the static header", () => {
    it("flag off", async () => {
      apiReturns(card({ searchIndexable: false }));
      expect(
        (await run(undefined, false)).res.headers.get("x-robots-tag"),
      ).toBe("noindex");
    });

    it("API error", async () => {
      apiReturns({}, 500);
      expect(
        (await run(undefined, false)).res.headers.get("x-robots-tag"),
      ).toBe("noindex");
    });

    it("timeout, which takes the catch path", async () => {
      fetchMock.mockRejectedValue(
        new DOMException("timed out", "TimeoutError"),
      );
      const { res, html } = await run(undefined, false);
      expect(res.headers.get("x-robots-tag")).toBe("noindex");
      expect(html).toContain("<title>Digital QR Card</title>");
    });

    it("non-JSON payload", async () => {
      fetchMock.mockResolvedValue(
        new Response("<html>bad gateway</html>", { status: 200 }),
      );
      expect(
        (await run(undefined, false)).res.headers.get("x-robots-tag"),
      ).toBe("noindex");
    });

    it("still lifts the header for an opted-in card", async () => {
      apiReturns(card({ searchIndexable: true }));
      expect(
        (await run(undefined, false)).res.headers.has("x-robots-tag"),
      ).toBe(false);
    });
  });

  describe("a page the function does not decide", () => {
    it("is noindex without the static header, and never fetches the card", async () => {
      const { res } = await run("/c/synthetic-owner/deeper", false);
      expect(res.headers.get("x-robots-tag")).toBe("noindex");
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("is noindex for an HTML error page on a card path", async () => {
      const res = await handler(request(), {
        next: async () =>
          new Response("<html>not found</html>", {
            status: 404,
            headers: { "content-type": "text/html" },
          }),
      });
      expect(res.status).toBe(404);
      expect(res.headers.get("x-robots-tag")).toBe("noindex");
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("is noindex for a HEAD request without the static header", async () => {
      const res = await handler(
        new Request("https://www.example.test/c/synthetic-owner", {
          method: "HEAD",
        }),
        { next: async () => staticShell(false) },
      );
      expect(res.headers.get("x-robots-tag")).toBe("noindex");
    });

    it("leaves a non-HTML response (the manifest) exactly as it was", async () => {
      const manifest = new Response("{}", {
        headers: { "content-type": "application/manifest+json" },
      });
      const res = await handler(
        request("/c/synthetic-owner/manifest.webmanifest"),
        {
          next: async () => manifest,
        },
      );
      expect(res).toBe(manifest);
      expect(res.headers.has("x-robots-tag")).toBe(false);
    });
  });
});

// What Meta's crawler (Facebook, Messenger, WhatsApp) sends. Netlify answers a Range request with 206 and a slice of
// the shell, which the handler used to hand back untouched, generic home tags included.
describe("card-meta edge handler: partial and conditional requests", () => {
  type NextRequest = Request | undefined;
  // Netlify's context.next(): called with no argument it forwards the incoming request unchanged, Range included,
  // and a Range request is answered 206 with a slice. Called with a request it forwards that one instead.
  const netlifyFor = (incoming: Request, seen: NextRequest[]) => ({
    next: async (req?: Request) => {
      seen.push(req);
      const forwarded = req ?? incoming;
      if (forwarded.headers.has("range")) {
        return new Response(SHELL.slice(0, 40), {
          status: 206,
          headers: {
            "content-type": "text/html; charset=utf-8",
            "content-range": `bytes 0-39/${SHELL.length}`,
          },
        });
      }
      if (forwarded.headers.has("if-none-match")) {
        return new Response(null, { status: 304 });
      }
      return staticShell();
    },
  });
  const crawler = (
    headers: Record<string, string>,
    path = "/c/synthetic-owner",
  ) =>
    new Request(`https://www.example.test${path}`, {
      headers: { "user-agent": "facebookexternalhit/1.1", ...headers },
    });

  it("gives a Range request the card's own tags, with a 200", async () => {
    apiReturns(
      card({ name: "Range Owner", title: "Engineer", org: "Example Co" }),
    );
    const seen: NextRequest[] = [];
    const incoming = crawler({ range: "bytes=0-524287" });
    const res = await handler(incoming, netlifyFor(incoming, seen));
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(res.headers.has("content-range")).toBe(false);
    expect(html).toContain(
      "<title>Range Owner, Engineer at Example Co — Digital QR Card</title>",
    );
    expect(seen[0]?.headers.has("range")).toBe(false);
  });

  it("drops If-Range, If-None-Match and If-Modified-Since too, and still rewrites", async () => {
    apiReturns(card({ name: "Conditional Owner" }));
    const seen: NextRequest[] = [];
    const incoming = crawler({
      "if-range": '"abc"',
      "if-none-match": '"abc"',
      "if-modified-since": "Mon, 30 Nov 2026 00:00:00 GMT",
    });
    const res = await handler(incoming, netlifyFor(incoming, seen));
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("Conditional Owner");
    for (const name of [
      "range",
      "if-range",
      "if-none-match",
      "if-modified-since",
    ]) {
      expect(seen[0]?.headers.has(name)).toBe(false);
    }
  });

  it("keeps the rest of the crawler's request, user agent included", async () => {
    apiReturns(card());
    const seen: NextRequest[] = [];
    const incoming = crawler({ range: "bytes=0-99" });
    await handler(incoming, netlifyFor(incoming, seen));
    expect(seen[0]?.headers.get("user-agent")).toBe("facebookexternalhit/1.1");
    expect(seen[0]?.method).toBe("GET");
  });

  it("passes nothing to next for a path it does not rewrite, so a ranged asset is untouched", async () => {
    const seen: NextRequest[] = [];
    const incoming = crawler(
      { range: "bytes=0-9" },
      "/c/synthetic-owner/icon-192.png",
    );
    const res = await handler(incoming, netlifyFor(incoming, seen));
    // Left exactly as Netlify answered it: the slice a ranged asset request should get.
    expect(res.status).toBe(206);
    expect(seen).toEqual([undefined]);
  });
});
