// Builds the card sitemap served at /sitemap-cards.xml by card-sitemap.ts.
// Pure, so Vitest can run it under Node.
//
// Fail closed: anything that is not a well formed list yields an empty urlset,
// and an entry that is not a plain slug is skipped rather than escaped into the
// file. A card that should not be listed is worse than a card that is missing.

export const SITE_ORIGIN = "https://www.digitalqrcard.com";

// The sitemap protocol allows 50,000 URLs per file.
export const MAX_SITEMAP_URLS = 50000;

// Same character set the backend allows for a slug (models/Card.js).
const SLUG_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;

const URLSET_OPEN =
  '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">';

export function emptyCardSitemap(): string {
  return `${URLSET_OPEN}\n</urlset>\n`;
}

function lastmod(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const date = new Date(value);
  if (Number.isNaN(date.getTime()) || date.getTime() > Date.now()) {
    return undefined;
  }
  return date.toISOString().slice(0, 10);
}

export function buildCardSitemap(entries: unknown): string {
  if (!Array.isArray(entries)) return emptyCardSitemap();
  const urls: string[] = [];
  for (const entry of entries) {
    if (urls.length >= MAX_SITEMAP_URLS) break;
    const slug = (entry as { slug?: unknown } | null)?.slug;
    if (typeof slug !== "string" || !SLUG_PATTERN.test(slug)) continue;
    const modified = lastmod((entry as { updatedAt?: unknown }).updatedAt);
    urls.push(
      `  <url><loc>${SITE_ORIGIN}/c/${slug.toLowerCase()}</loc>${
        modified ? `<lastmod>${modified}</lastmod>` : ""
      }</url>`,
    );
  }
  return urls.length === 0
    ? emptyCardSitemap()
    : `${URLSET_OPEN}\n${urls.join("\n")}\n</urlset>\n`;
}
