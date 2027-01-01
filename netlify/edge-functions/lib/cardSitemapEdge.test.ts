// @vitest-environment node
// Runs the real card-sitemap edge handler. Lives in lib/ because every top-level file under netlify/edge-functions/ is
// deployed as a function.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

type Handler = (request: Request) => Promise<Response>;
let handler: Handler;

beforeAll(async () => {
  vi.stubGlobal("Deno", { env: { get: () => undefined } });
  handler = (await import("../card-sitemap")).default as unknown as Handler;
});

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const get = (path = "/sitemap-cards.xml", method = "GET") =>
  handler(new Request(`https://www.example.test${path}`, { method }));

describe("card-sitemap edge handler", () => {
  it("lists what the API returns", async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify([
          { slug: "synthetic-owner", updatedAt: "2026-11-01T00:00:00Z" },
        ]),
      ),
    );
    const res = await get();
    expect(res.headers.get("content-type")).toContain("application/xml");
    expect(res.headers.get("cache-control")).toContain("s-maxage=300");
    expect(await res.text()).toContain("/c/synthetic-owner</loc>");
  });

  it.each([
    [
      "an API error",
      () => fetchMock.mockResolvedValue(new Response("{}", { status: 500 })),
    ],
    [
      "a timeout",
      () => fetchMock.mockRejectedValue(new DOMException("t", "TimeoutError")),
    ],
    [
      "a non-JSON body",
      () =>
        fetchMock.mockResolvedValue(new Response("<html>", { status: 200 })),
    ],
  ])("serves an empty list, uncached, on %s", async (_label, arrange) => {
    arrange();
    const res = await get();
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.text()).not.toContain("<url>");
  });

  it("does not reach the API for a URL with a query string", async () => {
    const res = await get("/sitemap-cards.xml?x=1");
    expect(res.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses methods other than GET and HEAD", async () => {
    expect((await get("/sitemap-cards.xml", "POST")).status).toBe(405);
  });
});
