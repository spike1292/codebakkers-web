/** URL-safe form of a tag, shared by the topic filter and the tag pages. */
export const tagSlug = (tag: string) => tag.toLowerCase().replace(/[^a-z0-9]+/g, "-");

/** The page that lists every post with this tag. */
export const tagHref = (tag: string) => `/blog/tag/${tagSlug(tag)}/`;
