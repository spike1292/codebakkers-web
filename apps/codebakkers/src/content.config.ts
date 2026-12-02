import { defineCollection } from "astro:content";
import { z } from "astro/zod";
import { glob } from "astro/loaders";

const posts = defineCollection({
  loader: glob({ pattern: "**/*.{md,mdx}", base: "./src/content/posts" }),
  schema: z.object({
    title: z.string(),
    description: z.string(),
    pubDate: z.coerce.date(),
    updatedDate: z.coerce.date().optional(),
    tags: z.array(z.string().trim().min(1, "a tag cannot be empty")).default([]),
    author: z.string().default("Henk Bakker"),
    type: z.enum(["field-report", "deep-dive"]).default("field-report"),
    draft: z.boolean().default(false),
  }),
});

export const collections = { posts };
