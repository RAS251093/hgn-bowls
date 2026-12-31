// What the news pages need from the posts collection.

import { getCollection } from "astro:content";
import type { ImageMetadata } from "astro";
import gameInProgress from "../assets/bowls-game-in-progress.jpg";
import clubGame from "../assets/hough-green-park-bowls-club-bowling-game.jpg";
import defaultCover from "../assets/two-crown-green-bowls.jpg";
import type { Part } from "./markdown";
import { newestFirst, type Post } from "./posts";

/** A published post, with its body ready to show. */
export type NewsPost = Post & { body: Part[] };

/** Published posts, newest first. */
export async function publishedPosts(): Promise<NewsPost[]> {
	return newestFirst(
		(await getCollection("posts")).map((entry) => entry.data),
	) as NewsPost[];
}

// The sample posts (src/fixtures) show the club's own photos, as sample:
// links, so builds without the API still have photos to lay out.
const samples: Record<string, ImageMetadata> = {
	"sample:bowls-game-in-progress": gameInProgress,
	"sample:club-game": clubGame,
	"sample:two-crown-green-bowls": defaultCover,
};

/** What Picture needs for a photo link: the link, or a sample's own image. */
export function photoSrc(url: string): ImageMetadata | string {
	const sample = samples[url];
	if (url.startsWith("sample:") && !sample)
		throw new Error(`news: no sample photo ${url}`);
	return sample ?? url;
}

/**
 * The image to show for a post on its card: its first cover, or the club's
 * photo of two bowls on the green when it has none. The default is
 * decorative (alt ""), because it says nothing about the post.
 */
export function coverOf(post: Post): {
	src: ImageMetadata | string;
	alt: string;
	isDefault: boolean;
} {
	const [first] = post.covers;
	return first
		? { src: photoSrc(first.url), alt: first.alt, isDefault: false }
		: { src: defaultCover, alt: "", isDefault: true };
}
