// Turns a post body (Markdown from the admin editor) into safe HTML at build
// time, with GitHub's Markdown extensions. Raw HTML in the Markdown is dropped rather than passed through, and
// the result is sanitised with GitHub's allowlist, so a post can't add
// scripts, styles, frames or javascript: links.
//
// Uploaded photos are written ![description](posts/…key), each on its own
// line; lines of them in a row make one block: a single photo, or a
// slideshow when there are several. postParts hands those blocks to the
// page separately, so it can resize them with Picture.
import type { Element, ElementContent, Root, RootContent } from "hast";
import rehypeSanitize from "rehype-sanitize";
import rehypeStringify from "rehype-stringify";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";
import {
	carouselElement,
	photosElement,
	type Slide,
} from "../components/ui/carousel.ts";
import { rehypeYoutube, remarkYoutubeIframes } from "./youtube.ts";

// The post title is the page's only h1, so body headings start at h2 (a
// "# heading" becomes h2, the same as the editor's subheadings), and none
// is more than one level below the heading before it. Screen reader users
// move by headings, and authors pick levels by how big they look.
function tidyHeadings() {
	return (tree: Root) => {
		let previous = 1;
		const visit = (node: Root | Element) => {
			for (const child of node.children) {
				if (child.type !== "element") continue;
				const m = /^h([1-6])$/.exec(child.tagName);
				if (m) {
					const level = Math.min(Math.max(Number(m[1]), 2), previous + 1);
					child.tagName = `h${level}`;
					previous = level;
				}
				visit(child);
			}
		};
		visit(tree);
	};
}

/** The object name every uploaded photo has (api/media/media.go). */
const uploaded = (src: unknown): src is string =>
	typeof src === "string" && src.startsWith("posts/");

const isBlank = (node: RootContent | ElementContent) =>
	node.type === "text" && !node.value.trim();

/**
 * After sanitising: a top-level paragraph of nothing but uploaded photos
 * becomes a photo block (figure[data-photos]), and its photos get their
 * links, for the page to resize with Picture. An uploaded photo anywhere
 * else (in a list, a quote or a sentence) is dropped: its link only lasts
 * an hour, so it can't be written into the page. So is a photo the API
 * gave no link for, rather than shown broken.
 */
function rehypePhotos({ images }: { images: Record<string, string> }) {
	const dropUploads = (node: Root | Element) => {
		node.children = node.children.filter((child) => {
			if (child.type !== "element") return true;
			if (child.tagName === "img" && uploaded(child.properties.src))
				return false;
			dropUploads(child);
			return true;
		}) as typeof node.children;
	};
	return (tree: Root) => {
		tree.children = tree.children.flatMap((node): RootContent[] => {
			if (node.type !== "element") return [node];
			const kids = node.children.filter(
				(c) => !isBlank(c) && !(c.type === "element" && c.tagName === "br"),
			);
			const photos =
				node.tagName === "p" &&
				kids.length > 0 &&
				kids.every(
					(c) =>
						c.type === "element" &&
						c.tagName === "img" &&
						uploaded(c.properties.src),
				);
			if (!photos) {
				dropUploads(node);
				return [node];
			}
			const linked = kids.flatMap((img) => {
				if (img.type !== "element") return [];
				const url = images[String(img.properties.src)];
				return url
					? [{ ...img, properties: { ...img.properties, src: url } }]
					: [];
			});
			if (!linked.length) return [];
			return [
				{
					type: "element",
					tagName: "figure",
					properties: { dataPhotos: "" },
					children: linked,
				},
			];
		});
	};
}

function photoBlock(node: RootContent): node is Element {
	return (
		node.type === "element" &&
		node.tagName === "figure" &&
		"dataPhotos" in node.properties
	);
}

export interface RenderOptions {
	/** Used at build time to fetch video titles and thumbnails. Leave unset to fetch nothing. */
	fetch?: typeof fetch;
	/** Links to the uploaded photos, by key. A photo without one isn't shown. */
	images?: Record<string, string>;
}

/** A piece of a post: sanitised HTML, or a block of photos between it. */
export type Part =
	| { type: "html"; html: string }
	| { type: "photos"; photos: Slide[] };

function processor({ fetch: get, images = {} }: RenderOptions) {
	return unified()
		.use(remarkParse)
		.use(remarkGfm) // pasted addresses become links; tables and strikethrough
		.use(remarkYoutubeIframes) // a YouTube embed iframe becomes a link, before raw HTML is dropped
		.use(remarkRehype) // no allowDangerousHtml: raw HTML never reaches the output
		.use(rehypeSanitize)
		.use(tidyHeadings)
		.use(rehypeYoutube, { fetch: get }) // after sanitising: the player markup is ours
		.use(rehypePhotos, { images }) // after sanitising: links come from the API, not the post
		.use(rehypeStringify);
}

/** The post as HTML and photo blocks, in order. */
export async function postParts(
	markdown: string,
	options: RenderOptions = {},
): Promise<Part[]> {
	const p = processor(options);
	const tree = await p.run(p.parse(markdown));
	const parts: Part[] = [];
	let run: RootContent[] = [];
	const flush = () => {
		if (run.some((node) => !isBlank(node)))
			parts.push({
				type: "html",
				html: p.stringify({ type: "root", children: run }),
			});
		run = [];
	};
	for (const node of tree.children) {
		if (!photoBlock(node)) {
			run.push(node);
			continue;
		}
		flush();
		parts.push({
			type: "photos",
			photos: node.children.flatMap((img) =>
				img.type === "element"
					? [
							{
								src: String(img.properties.src),
								alt: String(img.properties.alt ?? ""),
							},
						]
					: [],
			),
		});
	}
	flush();
	return parts;
}

/** A slideshow as HTML, for the admin preview's covers. */
export function carouselHtml(
	photos: Slide[],
	variant: Parameters<typeof carouselElement>[1],
): string {
	return unified()
		.use(rehypeStringify)
		.stringify({ type: "root", children: [carouselElement(photos, variant)] });
}

/**
 * The whole post as one piece of HTML, photos and slideshows included as
 * plain images: for the admin preview, which can't resize photos.
 */
export async function renderPost(
	markdown: string,
	options: RenderOptions = {},
): Promise<string> {
	const toHtml = unified().use(rehypeStringify);
	return (await postParts(markdown, options))
		.map((part) =>
			part.type === "html"
				? part.html
				: toHtml.stringify({
						type: "root",
						children: [photosElement(part.photos)],
					}),
		)
		.join("\n");
}
