// Published posts for the site build, from GET /api/posts. Local and CI
// builds without a build token use the sample posts in src/fixtures; a
// Cloudflare Pages build without one fails, so samples never go live.
import { samplePosts } from "../fixtures/posts.ts";

/** A photo to show: a link the build can download, and its description. */
export interface Photo {
	url: string;
	alt: string;
}

export interface Post {
	id: string;
	slug: string;
	title: string;
	description: string;
	bodyMd: string;
	/**
	 * The photos at the top, in order: one shows on its own, two or more as
	 * a slideshow. Empty means the club's default photo.
	 */
	covers: Photo[];
	/** Each uploaded photo's key in bodyMd, linked to a copy the build can download. */
	images: Record<string, string>;
	publishedAt: string;
	updatedAt: string;
}

interface ApiPost extends Omit<Post, "covers"> {
	covers: { key: string; alt: string }[];
	/** One-hour signed links to every cover and body photo, by key. */
	images: Record<string, string>;
}

export interface LoadOptions {
	apiUrl: string;
	buildToken: string;
	/** True on Cloudflare Pages (CF_PAGES=1), where samples must never be used. */
	onPages: boolean;
	fetch?: typeof fetch;
}

export async function loadPosts({
	apiUrl,
	buildToken,
	onPages,
	fetch: get = fetch,
}: LoadOptions): Promise<Post[]> {
	if (!buildToken) {
		if (onPages) {
			const branch = process.env.CF_PAGES_BRANCH ?? "unknown";
			throw new Error(
				`posts: BUILD_TOKEN isn't set for this build (branch ${branch}), so it can't read posts. ` +
					"Add it under Settings, Variables and Secrets for both Production and Preview, then retry the deployment.",
			);
		}
		return newestFirst(samplePosts);
	}
	const res = await get(`${apiUrl}/api/posts`, {
		headers: { Authorization: `Bearer ${buildToken}` },
	});
	if (!res.ok) {
		throw new Error(`posts: GET /api/posts answered ${res.status}`);
	}
	const { posts } = (await res.json()) as { posts: ApiPost[] };
	return newestFirst(
		posts.map((p) => ({
			...p,
			covers: p.covers.map(({ key, alt }) => {
				const url = p.images[key];
				if (!url) throw new Error(`posts: ${p.slug} has no link for ${key}`);
				return { url, alt };
			}),
		})),
	);
}

export function newestFirst(posts: Post[]): Post[] {
	return [...posts].sort(
		(a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt),
	);
}

/** "Friday 3 April", with the year added outside the current one. */
export function postDate(iso: string, now: Date = new Date()): string {
	const date = new Date(iso);
	const fmt = (o: Intl.DateTimeFormatOptions) =>
		new Intl.DateTimeFormat("en-GB", {
			timeZone: "Europe/London",
			...o,
		}).format(date);
	const thisYear = new Intl.DateTimeFormat("en-GB", {
		timeZone: "Europe/London",
		year: "numeric",
	}).format(now);
	const day = fmt({ weekday: "long", day: "numeric", month: "long" });
	const year = fmt({ year: "numeric" });
	return year === thisYear ? day : `${day} ${year}`;
}
