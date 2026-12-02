/** URL-safe form of a tag, shared by the topic filter and the tag pages. */
export const tagSlug = (tag: string) => tag.toLowerCase().replace(/[^a-z0-9]+/g, "-");

/** The page that lists every post with this tag. */
export const tagHref = (tag: string) => `/blog/tag/${tagSlug(tag)}/`;

/**
 * Every tag needs its own slug: two tags with one slug would share a page and a filter, and one
 * tag's posts would vanish. Throws at build time with the tags involved, so the fix is a rename.
 */
export function checkTagSlugs(tags: Iterable<string>) {
  const seen = new Map<string, string>();
  for (const tag of tags) {
    const slug = tagSlug(tag);
    if (!/[a-z0-9]/.test(slug))
      throw new Error(`Tag "${tag}" has no letters or digits for its URL.`);
    const other = seen.get(slug);
    if (other !== undefined && other !== tag)
      throw new Error(`Tags "${other}" and "${tag}" both become /blog/tag/${slug}/. Rename one.`);
    seen.set(slug, tag);
  }
}
