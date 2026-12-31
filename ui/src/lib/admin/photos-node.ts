// A block of uploaded photos in the post: one photo shows on its own, two
// or more as a slideshow (src/lib/markdown.ts). In Markdown it's one image
// per line, ![description](key), with nothing else on those lines:
//
//   ![Members on the green](posts/2026/12/01A.jpg)
//   ![The trophy](posts/2026/12/01B.jpg)
//
// In the editor it's the photos with a description field for each, built
// from the page's <template data-photos-block> (see PhotosViewOptions).
import { Node } from "@tiptap/core";
import { el, template } from "./dom.ts";
import type { Photo } from "./draft.ts";
import { PhotoList } from "./photo-list.ts";

export interface PhotosViewOptions {
	/** Links to show each photo by, by key. */
	urls: ReadonlyMap<string, string>;
	/**
	 * Uploads the chosen files and returns them as photos, saying how it's
	 * going in status. Files that fail are left out.
	 */
	upload: (files: File[], status: HTMLElement) => Promise<Photo[]>;
	/** Called with each block's photo list while it's in the editor; returns a function to call when it goes. */
	register: (list: PhotoList) => () => void;
}

export interface PhotosOptions {
	/** Leave unset for Markdown only (no editor on screen). */
	view: PhotosViewOptions | null;
}

declare module "@tiptap/core" {
	interface Commands<ReturnType> {
		photos: {
			/** Puts a block of photos after the part of the post the cursor is in. */
			insertPhotos: (photos: Photo[]) => ReturnType;
		};
	}
}

// One line of the block: an uploaded photo and nothing else.
const line = String.raw`[ \t]*!\[(?:\\.|[^\\\]])*\]\(posts\/[^()\s]*\)[ \t]*`;
const block = new RegExp(String.raw`^(?:${line}(?:\n|$))+`);
const startOfBlock = new RegExp(`^${line}$`, "m");
const image = /!\[((?:\\.|[^\\\]])*)\]\(([^()\s]*)\)/g;

const unescapeMarkdown = (s: string) => s.replace(/\\([!-/:-@[-`{-~])/g, "$1");
// Brackets and backslashes would end the description early, and *, _, `,
// ~, < and & would turn into formatting, a link or an entity on the site. A
// line break would end the block.
const escapeMarkdown = (s: string) =>
	s
		.replace(/\s+/g, " ")
		.trim()
		.replace(/[\\[\]*_`~<&]/g, "\\$&");

/** The photos written in a block's Markdown. */
export function parsePhotos(markdown: string): Photo[] {
	return [...markdown.matchAll(image)].map((m) => ({
		key: m[2] ?? "",
		alt: unescapeMarkdown(m[1] ?? ""),
	}));
}

/** A block's Markdown: one photo per line. */
export function photosMarkdown(photos: Photo[]): string {
	return photos
		.map(({ key, alt }) => `![${escapeMarkdown(alt)}](${key})`)
		.join("\n");
}

const isPhotos = (value: unknown): value is Photo[] =>
	Array.isArray(value) &&
	value.every(
		(p) =>
			typeof p === "object" &&
			p !== null &&
			typeof p.key === "string" &&
			typeof p.alt === "string",
	);

/**
 * The post itself: blocks, and photo blocks between them. Photos aren't in
 * the "block" group, so they can't go inside a list or a quote, where the
 * site couldn't show them as a photo block (src/lib/markdown.ts).
 */
export const PostDocument = Node.create({
	name: "doc",
	topNode: true,
	content: "(block | photos)+",
	renderMarkdown: (node, h) =>
		node.content ? h.renderChildren(node.content, "\n\n") : "",
});

export const Photos = Node.create<PhotosOptions>({
	name: "photos",
	atom: true,
	selectable: true,
	draggable: false,

	addOptions() {
		return { view: null };
	},

	addAttributes() {
		return {
			photos: {
				default: [],
				parseHTML: (element) => {
					try {
						const photos: unknown = JSON.parse(
							element.getAttribute("data-photos") ?? "[]",
						);
						return isPhotos(photos) ? photos : [];
					} catch {
						return [];
					}
				},
				renderHTML: (attributes) => ({
					"data-photos": JSON.stringify(attributes.photos),
				}),
			},
		};
	},

	// For copying and pasting within the editor.
	parseHTML() {
		return [{ tag: "figure[data-photos]" }];
	},

	renderHTML({ HTMLAttributes }) {
		return ["figure", HTMLAttributes];
	},

	markdownTokenizer: {
		name: "photos",
		level: "block",
		start: (src: string) => src.search(startOfBlock),
		tokenize(src: string) {
			const match = block.exec(src);
			if (!match) return undefined;
			return { type: "photos", raw: match[0], photos: parsePhotos(match[0]) };
		},
	},

	parseMarkdown(token) {
		return { type: "photos", attrs: { photos: token.photos ?? [] } };
	},

	renderMarkdown(node) {
		return photosMarkdown(node.attrs?.photos ?? []);
	},

	addCommands() {
		return {
			// After the top-level block the cursor is in: photos never go
			// inside a paragraph, list or quote.
			insertPhotos:
				(photos) =>
				({ state, commands }) => {
					const { $to } = state.selection;
					const at = $to.depth === 0 ? $to.pos : $to.after(1);
					return commands.insertContentAt(at, {
						type: this.name,
						attrs: { photos },
					});
				},
		};
	},

	addNodeView() {
		const view = this.options.view;
		if (!view) return null;
		return ({ node, getPos, editor }) => {
			const dom = el("[data-photos-block]", template("[data-photos-block]"));
			dom.contentEditable = "false";
			const kind = el("[data-photos-kind]", dom);
			const status = el("[data-photos-status]", dom);
			const file = el<HTMLInputElement>("input[type=file]", dom);

			const save = (photos: Photo[]) => {
				const pos = getPos();
				if (typeof pos !== "number") return;
				if (photos.length === 0) {
					editor
						.chain()
						.focus()
						.deleteRange({ from: pos, to: pos + 1 })
						.run();
					return;
				}
				editor.view.dispatch(
					editor.state.tr.setNodeMarkup(pos, undefined, { photos }),
				);
			};
			const showKind = (count: number) => {
				kind.textContent = count > 1 ? `Slideshow of ${count} photos` : "Photo";
			};
			const list = new PhotoList(node.attrs.photos, {
				list: el("[data-photos-list]", dom),
				urls: view.urls,
				noun: "photo",
				onChange: (photos) => {
					showKind(photos.length);
					save(photos);
				},
			});
			showKind(node.attrs.photos.length);
			const unregister = view.register(list);

			let gone = false;
			const onFile = async () => {
				const files = [...(file.files ?? [])];
				file.value = "";
				if (!files.length) return;
				file.disabled = true;
				try {
					const added = await view.upload(files, status);
					if (!added.length || editor.isDestroyed) return;
					// The block may have been deleted while they uploaded: then
					// they go in a new block rather than being lost.
					if (gone) editor.commands.insertPhotos(added);
					else list.add(added);
				} finally {
					file.disabled = false;
				}
			};
			file.addEventListener("change", onFile);

			let current = JSON.stringify(node.attrs.photos);
			return {
				dom,
				update(updated) {
					if (updated.type.name !== "photos") return false;
					// Typing a description changes the node too; only changes made
					// elsewhere (undo, redo) need the list redrawn.
					const next = JSON.stringify(updated.attrs.photos);
					if (next !== current && next !== JSON.stringify(list.photos())) {
						list.set(updated.attrs.photos);
						showKind(updated.attrs.photos.length);
					}
					current = next;
					return true;
				},
				// The fields and buttons inside are the admin's, not the editor's.
				stopEvent: (event) =>
					event.target instanceof Element &&
					Boolean(event.target.closest("input, button, label")),
				ignoreMutation: () => true,
				destroy() {
					gone = true;
					file.removeEventListener("change", onFile);
					unregister();
				},
			};
		};
	},
});
