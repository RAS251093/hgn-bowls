// Published posts, read from the API once per build (GET /api/posts with the
// build token). Bodies are rendered to sanitised HTML here, so pages only
// ever output the safe version; their photo blocks are kept apart (body),
// for the page to resize with Picture.
import { defineCollection } from "astro:content";
import { z } from "astro/zod";
import { apiUrl } from "./config";
import { postParts } from "./lib/markdown";
import { loadPosts } from "./lib/posts";

const posts = defineCollection({
	loader: {
		name: "posts-api",
		async load({ store, parseData, logger }) {
			const posts = await loadPosts({
				apiUrl,
				buildToken: process.env.BUILD_TOKEN ?? "",
				onPages: process.env.CF_PAGES === "1",
			});
			const live = Boolean(process.env.BUILD_TOKEN);
			if (!live)
				logger.warn("no BUILD_TOKEN, so the build uses the sample posts");
			store.clear();
			for (const post of posts) {
				const body = await postParts(post.bodyMd, {
					// Sample builds fetch nothing, so their videos have no thumbnail.
					fetch: live ? fetch : undefined,
					images: post.images,
				});
				const data = await parseData({
					id: post.slug,
					data: { ...post, body },
				});
				store.set({ id: post.slug, data });
			}
			logger.info(`${posts.length} published posts`);
		},
	},
	schema: z.object({
		id: z.string(),
		slug: z.string(),
		title: z.string(),
		description: z.string(),
		bodyMd: z.string(),
		covers: z.array(z.object({ url: z.string(), alt: z.string() })),
		images: z.record(z.string(), z.string()),
		body: z.array(
			z.discriminatedUnion("type", [
				z.object({ type: z.literal("html"), html: z.string() }),
				z.object({
					type: z.literal("photos"),
					photos: z.array(z.object({ src: z.string(), alt: z.string() })),
				}),
			]),
		),
		publishedAt: z.string(),
		updatedAt: z.string(),
	}),
});

export const collections = { posts };
