// @vitest-environment node
// Drives the real hello-meta edge handler: what a link-preview bot would be handed for a friend's card link.
// Lives in lib/ because every top-level file under netlify/edge-functions/ is deployed as a function.
//
// The stand-in shell carries NO x-robots-tag and an origin etag and cache-control, so every header the handler
// sets is one this test sees it set, and every one it leaves alone is one it would show.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { helloMeta, isHelloToken } from "./helloMeta";

const SHELL = `<!doctype html><html><head>
<meta name="description" content="generic" />
<meta property="og:title" content="generic" />
<meta property="og:description" content="generic" />
<meta property="og:image" content="https://x.test/generic.png" />
<meta name="twitter:title" content="generic" />
<meta name="twitter:description" content="generic" />
<meta name="twitter:image" content="https://x.test/generic.png" />
<title>Digital QR Card</title>
</head><body><div id="root"></div></body></html>`;

const PHONE = "+15551234567";
// The backend's shape: 24 lowercase hex, a dot, 32 lowercase hex.
const ID = "65f0c0ffee0000000000000a";
const SIGNATURE = "abcdef0123456789abcdef0123456789";
const TOKEN = `${ID}.${SIGNATURE}`;

type Handler = (
  request: Request,
  context: { next: (r?: Request) => Promise<Response> },
) => Promise<Response>;
let handler: Handler;
beforeAll(async () => {
  vi.stubGlobal("Deno", { env: { get: () => undefined } });
  handler = (await import("../hello-meta")).default as unknown as Handler;
});

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

const shell = () =>
  new Response(SHELL, {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      etag: '"origin-etag"',
      "content-length": String(SHELL.length),
      "cache-control": "public, max-age=3600",
    },
  });
const apiReturns = (body: unknown, status = 200) =>
  fetchMock.mockResolvedValue(new Response(JSON.stringify(body), { status }));
const preview = (over: Record<string, unknown> = {}) => ({
  card: {
    name: "Jane Smith",
    phoneNumbers: { cell: PHONE },
    layout: "classic",
  },
  ownerName: "Alex",
  state: "sent",
  ...over,
});

let received: Request | undefined | "not called";
const run = async (
  path = `/hello/${TOKEN}`,
  method = "GET",
  headers: Record<string, string> = {},
  origin: () => Response = shell,
) => {
  received = "not called";
  const res = await handler(
    new Request(`https://www.example.test${path}`, { method, headers }),
    {
      next: async (r) => {
        received = r;
        return origin();
      },
    },
  );
  return { res, html: await res.text() };
};

const expectSecretHeaders = (res: Response) => {
  expect(res.headers.get("x-robots-tag")).toBe("noindex");
  expect(res.headers.get("cache-control")).toBe("private, no-store");
  expect(res.headers.get("etag")).toBeNull();
};

describe("hello-meta edge handler: a real link", () => {
  it("names the friend and the owner in every preview tag", async () => {
    apiReturns(preview());
    const { html } = await run();
    for (const tag of [
      "<title>Jane Smith, your digital card is ready</title>",
      'property="og:title" content="Jane Smith, your digital card is ready"',
      'property="og:description" content="Alex made this for you."',
      'property="og:image" content="https://www.digitalqrcard.com/og-default.png"',
      'name="twitter:title" content="Jane Smith, your digital card is ready"',
      'name="twitter:description" content="Alex made this for you."',
      'name="twitter:image" content="https://www.digitalqrcard.com/og-default.png"',
      'name="description" content="Alex made this for you."',
    ]) {
      expect(html, tag).toContain(tag);
    }
    expect(html).not.toContain("generic");
  });

  it("asks the API for this token and never puts the phone number in the page", async () => {
    apiReturns(preview());
    const { html } = await run();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(
      `https://api.digitalqrcard.com/gifted-cards/preview/${TOKEN}`,
    );
    expect(html).not.toContain(PHONE);
    expect(html).not.toContain("5551234567");
  });

  it("sets noindex, no shared caching and no etag on the rewritten page", async () => {
    apiReturns(preview());
    const { res } = await run();
    expectSecretHeaders(res);
    expect(res.headers.get("content-length")).toBeNull();
  });

  it("is noindex whatever the trailing slash", async () => {
    apiReturns(preview());
    const { res } = await run(`/hello/${TOKEN}/`);
    expectSecretHeaders(res);
  });

  it("asks the origin for the whole page: no range or conditional header reaches it", async () => {
    apiReturns(preview());
    await run(`/hello/${TOKEN}`, "GET", {
      range: "bytes=0-99",
      "if-range": '"origin-etag"',
      "if-none-match": '"origin-etag"',
      "if-modified-since": "Wed, 21 Oct 2015 07:28:00 GMT",
      "user-agent": "WhatsApp/2.23",
    });
    expect(received).toBeInstanceOf(Request);
    const asked = received as Request;
    for (const name of [
      "range",
      "if-range",
      "if-none-match",
      "if-modified-since",
    ]) {
      expect(asked.headers.get(name), name).toBeNull();
    }
    // Everything else about the request is left alone.
    expect(asked.headers.get("user-agent")).toBe("WhatsApp/2.23");
  });

  it("escapes a name made of markup, so it cannot break out of an attribute", async () => {
    apiReturns(preview({ card: { name: 'Jane "><script>x</script>' } }));
    const { html } = await run();
    expect(html).not.toContain("<script>x</script>");
    expect(html).toContain("&quot;&gt;&lt;script&gt;");
  });

  it("is not changed by a $ in the name", async () => {
    apiReturns(preview({ card: { name: "Cash $$ Co" } }));
    expect((await run()).html).toContain(
      "Cash $$ Co, your digital card is ready",
    );
  });
});

describe("hello-meta edge handler: when the preview cannot be made", () => {
  it.each([[404], [410], [429], [500]])(
    "hands back the untouched shell, held back from caches and search, when the API says %s",
    async (status) => {
      apiReturns({ message: "x" }, status);
      const { res, html } = await run();
      expect(html).toBe(SHELL);
      expectSecretHeaders(res);
    },
  );

  it("does the same when the answer has no usable name", async () => {
    apiReturns({ card: {}, ownerName: "Alex" });
    const { res, html } = await run();
    expect(html).toBe(SHELL);
    expectSecretHeaders(res);
  });

  // Each of these throws inside the handler's try block, which is the path that returns the origin's own response.
  it.each([
    [
      "malformed JSON",
      () =>
        fetchMock.mockResolvedValue(new Response("{not json", { status: 200 })),
    ],
    [
      "an HTML body",
      () =>
        fetchMock.mockResolvedValue(
          new Response("<html></html>", { status: 200 }),
        ),
    ],
    [
      "an empty body",
      () => fetchMock.mockResolvedValue(new Response("", { status: 200 })),
    ],
    [
      "a 204",
      () => fetchMock.mockResolvedValue(new Response(null, { status: 204 })),
    ],
    ["a rejected fetch", () => fetchMock.mockRejectedValue(new Error("down"))],
    [
      "a timeout",
      () =>
        fetchMock.mockRejectedValue(new DOMException("slow", "TimeoutError")),
    ],
  ])(
    "hands back the shell with the origin's caching replaced after %s",
    async (_name, arrange) => {
      arrange();
      const { res, html } = await run();
      expect(html).toBe(SHELL);
      expectSecretHeaders(res);
      expect(res.status).toBe(200);
      // The body is the origin's, unread, so its length still holds.
      expect(res.headers.get("content-length")).toBe(String(SHELL.length));
    },
  );
});

describe("hello-meta edge handler: the timeout on the preview call", () => {
  it("passes a signal to the API call", async () => {
    apiReturns(preview());
    await run();
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  // A call that only ends when its signal aborts: with no signal it never ends, so the test cannot pass by a
  // different path to the same shell.
  it("gives up on a call that does not answer, and hands back the shell", async () => {
    fetchMock.mockImplementation(
      (_url: string, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("slow", "TimeoutError")),
          );
        }),
    );
    const { res, html } = await run();
    expect(html).toBe(SHELL);
    expectSecretHeaders(res);
  }, 6000);
});

describe("hello-meta edge handler: every HTML answer at a token's address", () => {
  it("holds a HEAD request's answer back from caches and search", async () => {
    const { res } = await run(`/hello/${TOKEN}`, "HEAD");
    expectSecretHeaders(res);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    [404, "a 404 from the origin"],
    [206, "a partial answer"],
  ])("holds back %s: %s, keeping its status and body", async (status) => {
    const { res, html } = await run(
      `/hello/${TOKEN}`,
      "GET",
      {},
      () =>
        new Response(SHELL, {
          status,
          headers: {
            "content-type": "text/html; charset=utf-8",
            etag: '"origin-etag"',
            "cache-control": "public, max-age=3600",
          },
        }),
    );
    expect(res.status).toBe(status);
    expectSecretHeaders(res);
    expect(html).toBe(SHELL);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("leaves a token-shaped path's non-HTML answer alone", async () => {
    const { res } = await run(
      `/hello/${TOKEN}`,
      "GET",
      {},
      () =>
        new Response("{}", {
          status: 200,
          headers: { "content-type": "application/json", etag: '"x"' },
        }),
    );
    expect(res.headers.get("etag")).toBe('"x"');
  });

  it("does not turn a path that is not a token into a secret one", async () => {
    const { res } = await run("/hello/preview");
    expect(res.headers.get("x-robots-tag")).toBe("noindex");
    // Only noindex was added: the origin's own caching is left as it was.
    expect(res.headers.get("cache-control")).toBe("public, max-age=3600");
    expect(res.headers.get("etag")).toBe('"origin-etag"');
  });
});

describe("hello-meta edge handler: paths that are not a token", () => {
  const long = (n: number) => `${"x".repeat(n)}.y`;
  it.each([
    ["the preview frame", "/hello/preview"],
    ["the resume page", "/hello/resume"],
    ["a file name", "/hello/index.html"],
    ["two short parts", "/hello/a.b"],
    ["a dotted word", "/hello/preview.x"],
    ["10,000 characters and a dot", `/hello/${long(10_000)}`],
    ["200,000 characters and a dot", `/hello/${long(200_000)}`],
    ["uppercase hex", `/hello/${ID.toUpperCase()}.${SIGNATURE.toUpperCase()}`],
    ["a short id", `/hello/${ID.slice(1)}.${SIGNATURE}`],
    ["a long signature", `/hello/${ID}.${SIGNATURE}0`],
    ["a newline after it", `/hello/${ID}.${SIGNATURE}%0A`],
    ["an encoded newline in it", "/hello/a.b%0A"],
    ["an encoded slash in it", "/hello/x%2Fy.z"],
    ["a path under it", `/hello/${TOKEN}/x`],
    ["a prefix", `/hello/z${TOKEN}`],
  ])("does not look up %s, and still sets noindex", async (_name, path) => {
    const { res, html } = await run(path);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(res.headers.get("x-robots-tag")).toBe("noindex");
    expect(html).toBe(SHELL);
    // The origin is asked the ordinary way, with the request as it came.
    expect(received).toBeUndefined();
  });

  it("does not look up a real token on a HEAD request, and still sets noindex", async () => {
    const { res } = await run(`/hello/${TOKEN}`, "HEAD");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(res.headers.get("x-robots-tag")).toBe("noindex");
  });
});

describe("isHelloToken", () => {
  it.each([
    [TOKEN, true],
    [`${"0".repeat(24)}.${"f".repeat(32)}`, true],
    [`x${TOKEN}`, false],
    [`${TOKEN}x`, false],
    [`${TOKEN}\n`, false],
    [`\n${TOKEN}`, false],
    [`${ID.toUpperCase()}.${SIGNATURE}`, false],
    [`${ID}.${SIGNATURE.toUpperCase()}`, false],
    [`${ID}x${SIGNATURE}`, false],
    [`${ID}-${SIGNATURE}`, false],
    [`${ID}${SIGNATURE}`, false],
    [`${ID.slice(1)}.${SIGNATURE}`, false],
    [`${ID}0.${SIGNATURE}`, false],
    [`${ID}.${SIGNATURE.slice(1)}`, false],
    [`${ID}.${SIGNATURE}0`, false],
    [`${"z".repeat(24)}.${"z".repeat(32)}`, false],
    ["resume", false],
    ["preview", false],
    ["", false],
  ])("%j is %s", (value, expected) => {
    expect(isHelloToken(value)).toBe(expected);
  });
});

describe("helloMeta", () => {
  it("uses only the owner's first name", () => {
    expect(helloMeta(preview({ ownerName: "Alex Rivera" }))?.description).toBe(
      "Alex made this for you.",
    );
  });

  it("has a line for an empty owner name", () => {
    expect(helloMeta(preview({ ownerName: "" }))?.description).toBe(
      "Someone made this for you.",
    );
  });

  it("cuts a long first name at 50 code points, not in the middle of one", () => {
    const description = helloMeta(
      preview({ ownerName: "😀".repeat(60) }),
    )?.description;
    expect(description).toBe(`${"😀".repeat(50)} made this for you.`);
    expect(Array.from("A".repeat(50)).length).toBe(50);
    expect(helloMeta(preview({ ownerName: "A".repeat(80) }))?.description).toBe(
      `${"A".repeat(50)} made this for you.`,
    );
    expect(helloMeta(preview({ ownerName: "A".repeat(50) }))?.description).toBe(
      `${"A".repeat(50)} made this for you.`,
    );
  });

  // Built from code points: invisible characters pasted into the source would be invisible to the next reader.
  const ZERO_WIDTH_SPACE = String.fromCharCode(0x200b);
  const WORD_JOINER = String.fromCharCode(0x2060);
  const NBSP = String.fromCharCode(0xa0);

  it.each([
    ["zero-width characters only", ZERO_WIDTH_SPACE.repeat(3)],
    ["a word joiner and spaces", ` ${WORD_JOINER}  ${NBSP}`],
    ["spaces only", "    "],
  ])("treats an owner name of %s as empty", (_name, ownerName) => {
    expect(helloMeta(preview({ ownerName }))?.description).toBe(
      "Someone made this for you.",
    );
  });

  it("reads past an invisible first word to the name", () => {
    expect(
      helloMeta(preview({ ownerName: `${ZERO_WIDTH_SPACE} Alex` }))
        ?.description,
    ).toBe("Alex made this for you.");
  });

  it("gives nothing for a card name that has no visible character", () => {
    expect(helloMeta(preview({ card: { name: ZERO_WIDTH_SPACE } }))).toBeNull();
    expect(helloMeta(preview({ card: { name: ` ${NBSP} ` } }))).toBeNull();
  });

  it.each([
    [null],
    ["x"],
    [{}],
    [{ card: {} }],
    [{ card: { name: "  " } }],
    [{ card: { name: "a".repeat(101) } }],
  ])("gives nothing for %j", (input) => {
    expect(helloMeta(input)).toBeNull();
  });
});

describe("helloMeta: names that only look like names", () => {
  // Built from code points: invisible or direction-changing characters typed into the source would be
  // invisible to the next reader.
  const char = (code: number) => String.fromCharCode(code);
  const COMBINING_ACUTE = char(0x301);
  const HANGUL_FILLER = char(0x3164);
  const BRAILLE_BLANK = char(0x2800);
  const RIGHT_TO_LEFT_OVERRIDE = char(0x202e);
  const ZWNJ = char(0x200c);
  const LONE_SURROGATE = char(0xd800);

  const BLANKS: Array<[string, string]> = [
    ["only combining marks", COMBINING_ACUTE.repeat(3)],
    ["the Hangul filler U+3164", HANGUL_FILLER.repeat(2)],
    ["the Hangul choseong filler U+115F", char(0x115f)],
    ["the Hangul jungseong filler U+1160", char(0x1160)],
    ["the halfwidth Hangul filler U+FFA0", char(0xffa0)],
    ["the blank braille pattern", BRAILLE_BLANK],
    ["a lone surrogate half", LONE_SURROGATE],
    ["a filler, a mark and a space", ` ${HANGUL_FILLER}${COMBINING_ACUTE} `],
  ];

  it.each(BLANKS)(
    "treats an owner name of %s as empty",
    (_label, ownerName) => {
      expect(helloMeta(preview({ ownerName }))?.description).toBe(
        "Someone made this for you.",
      );
    },
  );

  it.each(BLANKS)("gives no preview for a card name of %s", (_label, name) => {
    expect(helloMeta(preview({ card: { name } }))).toBeNull();
  });

  it("reads past a blank first word to the name after it", () => {
    expect(
      helloMeta(preview({ ownerName: `${HANGUL_FILLER} Alex` }))?.description,
    ).toBe("Alex made this for you.");
  });

  it("reads past a lone surrogate first word to the name after it", () => {
    expect(
      helloMeta(preview({ ownerName: `${LONE_SURROGATE} Alex` }))?.description,
    ).toBe("Alex made this for you.");
  });

  it("keeps a combining mark that sits on a letter", () => {
    expect(
      helloMeta(preview({ ownerName: `e${COMBINING_ACUTE}mile` }))?.description,
    ).toBe(`e${COMBINING_ACUTE}mile made this for you.`);
  });

  it("takes a direction override out of the name that goes in the sentence", () => {
    const description = helloMeta(
      preview({ ownerName: `${RIGHT_TO_LEFT_OVERRIDE}Alex` }),
    )?.description;
    expect(description).toBe("Alex made this for you.");
    expect(description).not.toContain(RIGHT_TO_LEFT_OVERRIDE);
  });

  it("keeps a joiner, which some scripts spell a name with", () => {
    expect(helloMeta(preview({ ownerName: `a${ZWNJ}b` }))?.description).toBe(
      `a${ZWNJ}b made this for you.`,
    );
  });

  it("takes a direction override out of the card name that goes in the title", () => {
    const meta = helloMeta(
      preview({ card: { name: `${RIGHT_TO_LEFT_OVERRIDE}Jane` } }),
    );
    expect(meta?.title).toBe("Jane, your digital card is ready");
    expect(meta?.title).not.toContain(RIGHT_TO_LEFT_OVERRIDE);
  });

  it("takes a lone surrogate out of a name, and keeps a surrogate pair", () => {
    expect(
      helloMeta(preview({ card: { name: `Jane${LONE_SURROGATE}` } }))?.title,
    ).toBe("Jane, your digital card is ready");
    expect(
      helloMeta(preview({ ownerName: `Al${LONE_SURROGATE}ex` }))?.description,
    ).toBe("Alex made this for you.");
    expect(helloMeta(preview({ card: { name: "Jane 😀" } }))?.title).toBe(
      "Jane 😀, your digital card is ready",
    );
  });

  it("keeps a joiner in a card name", () => {
    expect(helloMeta(preview({ card: { name: `a${ZWNJ}b` } }))?.title).toBe(
      `a${ZWNJ}b, your digital card is ready`,
    );
  });
});
