import { describe, expect, it } from "vitest";
import {
  CardStatus,
  DECISION_META_NAME,
  INDEX_DECISION,
  applyIndexDecision,
  injectIndexDecisionMeta,
  isSearchIndexable,
  withNoindex,
} from "./cardIndexing";
import {
  MAX_SITEMAP_URLS,
  buildCardSitemap,
  emptyCardSitemap,
} from "./cardSitemap";
import {
  CardStatus as SPA_CARD_STATUS,
  DECISION_META_NAME as SPA_DECISION_META_NAME,
  INDEX_DECISION as SPA_INDEX_DECISION,
} from "../../../src/utils/cardSearch";

const live = { name: "Synthetic Owner", cardStatus: CardStatus.Live };

describe("isSearchIndexable", () => {
  it("is true only for a live, named card with the literal flag true", () => {
    expect(isSearchIndexable({ ...live, searchIndexable: true })).toBe(true);
  });

  it.each([[undefined], [null], ["true"], [1], [false], [{}]])(
    "is false when the flag is %j",
    (flag) => {
      expect(isSearchIndexable({ ...live, searchIndexable: flag })).toBe(false);
    },
  );

  it.each([
    ["null", null],
    ["a string", "card"],
    ["an array", []],
    ["a nameless card", { cardStatus: "live", searchIndexable: true }],
    ["a blank name", { ...live, name: "  ", searchIndexable: true }],
    [
      "an archived card",
      { ...live, cardStatus: "archive", searchIndexable: true },
    ],
    ["a card with no status", { name: "X", searchIndexable: true }],
  ])("is false for %s", (_label, value) => {
    expect(isSearchIndexable(value)).toBe(false);
  });
});

describe("applyIndexDecision", () => {
  it("sets noindex over any existing value when the card is not indexable", () => {
    const headers = new Headers({ "x-robots-tag": "all" });
    applyIndexDecision(headers, false);
    expect(headers.get("x-robots-tag")).toBe("noindex");
  });

  it("removes the header when the card is indexable", () => {
    const headers = new Headers({ "x-robots-tag": "noindex" });
    applyIndexDecision(headers, true);
    expect(headers.has("x-robots-tag")).toBe(false);
  });
});

describe("withNoindex", () => {
  it("sets noindex on a copy, over any other value, and keeps body and status", async () => {
    const original = new Response("body", {
      status: 404,
      headers: { "x-robots-tag": "all", "content-type": "text/html" },
    });
    const copy = withNoindex(original);
    expect(copy.headers.get("x-robots-tag")).toBe("noindex");
    expect(copy.status).toBe(404);
    expect(copy.headers.get("content-type")).toBe("text/html");
    expect(await copy.text()).toBe("body");
    expect(original.headers.get("x-robots-tag")).toBe("all");
  });

  it("handles a status that cannot carry a body", () => {
    const copy = withNoindex(new Response(null, { status: 304 }));
    expect(copy.status).toBe(304);
    expect(copy.headers.get("x-robots-tag")).toBe("noindex");
  });
});

describe("injectIndexDecisionMeta", () => {
  it("adds one escaped meta before </head>", () => {
    const html = injectIndexDecisionMeta(
      "<head><title>t</title></head><body/>",
      'a"b<c',
    );
    const tag = `<meta name="${DECISION_META_NAME}" content="index" data-card="a&quot;b&lt;c" />`;
    expect(html).toBe(`<head><title>t</title>${tag}</head><body/>`);
  });

  it("leaves a document with no head alone, so the page stays noindex", () => {
    expect(injectIndexDecisionMeta("<body/>", "x")).toBe("<body/>");
  });

  it("uses the same meta name, decision value and card statuses as the page", () => {
    expect(DECISION_META_NAME).toBe(SPA_DECISION_META_NAME);
    expect(INDEX_DECISION).toBe(SPA_INDEX_DECISION);
    expect(CardStatus).toEqual(SPA_CARD_STATUS);
  });
});

describe("buildCardSitemap", () => {
  const urls = (xml: string) =>
    [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);

  it("lists slugs under /c/ with a lastmod date", () => {
    const xml = buildCardSitemap([
      { slug: "Synthetic-Owner", updatedAt: "2026-11-01T10:00:00.000Z" },
    ]);
    expect(urls(xml)).toEqual([
      "https://www.digitalqrcard.com/c/synthetic-owner",
    ]);
    expect(xml).toContain("<lastmod>2026-11-01</lastmod>");
  });

  it("omits a lastmod that is invalid or in the future", () => {
    const xml = buildCardSitemap([
      { slug: "a", updatedAt: "not a date" },
      { slug: "b", updatedAt: "2999-01-01T00:00:00.000Z" },
    ]);
    expect(xml).not.toContain("<lastmod>");
    expect(urls(xml)).toHaveLength(2);
  });

  it("skips entries that are not a plain slug, never escaping them into the file", () => {
    const xml = buildCardSitemap([
      { slug: "ok" },
      { slug: "a/b" },
      { slug: "x<y" },
      { slug: "" },
      { slug: 7 },
      null,
      "text",
      { slug: "a".repeat(101) },
    ]);
    expect(urls(xml)).toEqual(["https://www.digitalqrcard.com/c/ok"]);
  });

  it.each([[null], [undefined], [{}], ["x"], [[]]])(
    "is empty for %j",
    (input) => {
      expect(buildCardSitemap(input)).toBe(emptyCardSitemap());
    },
  );

  it("carries nothing but url, loc and lastmod", () => {
    const xml = buildCardSitemap([
      {
        slug: "a",
        updatedAt: "2026-01-01",
        phone: "+1 555 0100",
        email: "x@example.test",
      },
    ]);
    expect(xml).not.toContain("555");
    expect(xml).not.toContain("example.test");
  });

  it("stops at the protocol limit", () => {
    const many = Array.from({ length: MAX_SITEMAP_URLS + 5 }, (_, i) => ({
      slug: `c${i}`,
    }));
    expect(urls(buildCardSitemap(many))).toHaveLength(MAX_SITEMAP_URLS);
  });
});
