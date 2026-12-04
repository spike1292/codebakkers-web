import type { APIRoute, GetStaticPaths } from "astro";
import { getCollection, type CollectionEntry } from "astro:content";
import { readFile } from "node:fs/promises";
import satori from "satori";
import sharp from "sharp";

const font = (pkg: string, file: string) =>
  readFile(`node_modules/@fontsource/${pkg}/files/${file}`);
const fonts = Promise.all([
  font("bricolage-grotesque", "bricolage-grotesque-latin-800-normal.woff"),
  font("jetbrains-mono", "jetbrains-mono-latin-600-normal.woff"),
]);

export const getStaticPaths = (async () => {
  const posts = await getCollection("posts", ({ data }) => !data.draft);
  return posts.map((post) => ({ params: { slug: post.id }, props: { post } }));
}) satisfies GetStaticPaths;

const el = (style: object, children?: unknown) => ({ type: "div", props: { style, children } });
const mono = { fontFamily: "M", fontSize: 18, letterSpacing: 1.5, textTransform: "uppercase" };

export const GET: APIRoute = async ({ props }) => {
  const { title, type, tags } = (props.post as CollectionEntry<"posts">).data;
  const [brico, jet] = await fonts;
  const pill = (text: string, bg: string, color = "#15211c") =>
    el(
      {
        ...mono,
        background: bg,
        color,
        borderRadius: 99,
        padding: "8px 18px",
        border: "3px solid #15211c",
      },
      text,
    );

  const svg = await satori(
    el(
      {
        display: "flex",
        width: 1200,
        height: 630,
        padding: 24,
        boxSizing: "border-box",
        background: "#f5eedc",
      },
      el(
        {
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          flex: 1,
          padding: "44px 52px",
          borderRadius: 28,
          background: "#8fcbf0",
          backgroundImage: "radial-gradient(circle, rgba(21,33,28,.22) 10%, transparent 12%)",
          backgroundSize: "22px 22px",
          color: "#15211c",
          fontFamily: "B",
        },
        [
          el({ display: "flex", justifyContent: "space-between", alignItems: "center" }, [
            el(
              { display: "flex", alignItems: "center", gap: 14, fontSize: 34, letterSpacing: -1 },
              [
                el(
                  {
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    width: 52,
                    height: 52,
                    borderRadius: 99,
                    background: "#ffc93c",
                    fontSize: 26,
                  },
                  "cb",
                ),
                "CodeBakkers",
              ],
            ),
            el({ ...mono, fontSize: 15 }, "Henk Bakker · Frontend Platform Lead"),
          ]),
          el(
            {
              fontSize: title.length > 90 ? 50 : title.length > 60 ? 60 : 72,
              lineHeight: 1.02,
              letterSpacing: -2.5,
            },
            title,
          ),
          el({ display: "flex", alignItems: "center", gap: 12 }, [
            pill(type === "deep-dive" ? "Deep dive" : "Field report", "#ffc93c"),
            ...tags.slice(0, 3).map((t) => pill(t, "#fffbf2")),
            el({ flex: 1, height: 3, background: "#15211c" }),
            pill("codebakkers.com/blog", "#15211c", "#fffbf2"),
          ]),
        ],
      ),
    ),
    {
      width: 1200,
      height: 630,
      fonts: [
        { name: "B", data: brico, weight: 800 },
        { name: "M", data: jet, weight: 600 },
      ],
    },
  );
  const png = await sharp(Buffer.from(svg))
    .png({ palette: true, quality: 90, effort: 10 })
    .toBuffer();
  return new Response(new Uint8Array(png), { headers: { "Content-Type": "image/png" } });
};
