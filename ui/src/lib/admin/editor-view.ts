// The post editor: headline, description and the post itself as rich text.
// Admins never see Markdown: the toolbar formats text, and the body is
// turned into Markdown only when it's saved. Saving happens by itself after
// each pause in typing (autosave.ts); the status line says how it went.
import { Editor } from "@tiptap/core";
import { enhanceCarousels } from "../../components/ui/carousel";
import { carouselHtml, renderPost } from "../markdown";
import type { Api } from "./api";
import { Autosave, type SaveStatus } from "./autosave";
import { el, Forbidden, type View } from "./dom";
import {
	bodyPhotos,
	type Draft,
	type FieldErrors,
	limits,
	type Photo,
	validateDraft,
} from "./draft";
import { linkAddress } from "./links";
import { editorExtensions, fromMarkdown, toMarkdown } from "./markdown";
import { PhotoList } from "./photo-list";
import { publisher } from "./publish";
import { UploadError, uploadImage } from "./upload";

interface StoredPost extends Draft {
	id: string;
	status: "draft" | "published";
	slug: string | null;
	/** Links to the post's photos valid for an hour, by key, for those the API could sign. */
	imageUrls?: Record<string, string>;
}

/** Uploads chosen photos, saying how it's going in status; at most room of them. */
type Uploader = (
	files: File[],
	status: HTMLElement,
	room: { left: number; full: string },
) => Promise<Photo[]>;

// Says how uploading is going, or what went wrong, under the photos.
function say(status: HTMLElement, message: string, error = false) {
	status.textContent = message;
	if (error) status.dataset.tone = "error";
	else delete status.dataset.tone;
}

export interface EditorOptions {
	/** Called once a new post has been saved for the first time. */
	onCreated: (id: string) => void;
	/** Called once the post has been deleted, to leave the editor. */
	onDeleted: (id: string) => void;
}

const london = new Intl.DateTimeFormat("en-GB", {
	timeZone: "Europe/London",
	hour: "2-digit",
	minute: "2-digit",
	hourCycle: "h23",
});

// Shows or clears a field's error beside it (Field with liveErrors).
function fieldError(control: HTMLElement, message: string | undefined) {
	const box = control
		.closest(".group")
		?.querySelector<HTMLElement>("[data-field-error]");
	if (message) control.setAttribute("aria-invalid", "true");
	else control.removeAttribute("aria-invalid");
	if (!box) return;
	box.hidden = !message;
	el("[data-message]", box).textContent = message ?? "";
}

export async function openEditor(
	api: Api,
	id: string | null,
	{ onCreated, onDeleted }: EditorOptions,
): Promise<View> {
	const view = el("[data-view=edit]");
	const form = el<HTMLFormElement>("[data-editor-form]", view);
	const heading = el("[data-editor-heading]", view);
	const statusLine = el("[data-save-status]", view);
	const conflict = el("[data-conflict]", view);
	const loadError = el("[data-editor-error]", view);
	const loading = el("[data-editor-loading]", view);
	const title = el<HTMLInputElement>("#post-title", view);
	const description = el<HTMLTextAreaElement>("#post-description", view);
	const bodyError = el("[data-body-error]", view);
	const mount = el("[data-editor-mount]", view);

	view.hidden = false;
	form.hidden = true;
	conflict.hidden = true;
	loadError.hidden = true;
	statusLine.textContent = "";
	heading.textContent = id ? "Edit post" : "Write a post";
	document.title = `${heading.textContent} · Club admin`;
	const nothing: View = { leave: async () => {} };

	let post: StoredPost | null = null;
	let etag = "";
	if (id) {
		loading.hidden = false;
		const res = await api(`/api/admin/posts/${encodeURIComponent(id)}`).finally(
			() => {
				loading.hidden = true;
			},
		);
		if (res.status === 403) throw new Forbidden();
		if (!res.ok) {
			loadError.hidden = false;
			return nothing;
		}
		post = (await res.json()) as StoredPost;
		etag = res.headers.get("ETag") ?? "";
	}

	title.value = post?.title ?? "";
	description.value = post?.description ?? "";
	for (const control of [title, description]) fieldError(control, undefined);
	bodyError.hidden = true;
	form.hidden = false;

	// Every photo's link, by key: signed by the API, or a file just chosen.
	const urls = new Map(Object.entries(post?.imageUrls ?? {}));
	const chosen: string[] = []; // object URLs, freed on leaving
	// The photo lists on screen, so a held-back publish can show all their problems.
	const lists = new Set<PhotoList>();
	// Problems with photos in the post show under it only once publishing
	// is held back; until then each shows beside its own description.
	let showPhotoProblems = false;

	const upload: Uploader = async (files, status, { left, full }) => {
		const sending = files.slice(0, Math.max(0, left));
		let problem = sending.length < files.length ? full : "";
		const photos: Photo[] = [];
		for (const [i, file] of sending.entries()) {
			say(
				status,
				sending.length > 1
					? `Uploading photo ${i + 1} of ${sending.length}…`
					: "Uploading the photo…",
			);
			try {
				const key = await uploadImage(api, file);
				const url = URL.createObjectURL(file);
				chosen.push(url);
				urls.set(key, url);
				photos.push({ key, alt: "" });
			} catch (err) {
				const message =
					err instanceof UploadError
						? err.message
						: "The photo didn't upload. Try again.";
				problem = sending.length > 1 ? `${file.name}: ${message}` : message;
			}
		}
		say(status, problem, Boolean(problem));
		return photos;
	};
	const bodyRoom = () => ({
		left: limits.bodyPhotos - bodyPhotos(toMarkdown(editor.getJSON())).length,
		full: `A post can have up to ${limits.bodyPhotos} photos, so not all of them were added`,
	});

	const editor: Editor = new Editor({
		element: mount,
		extensions: editorExtensions({
			urls,
			upload: (files, status) => upload(files, status, bodyRoom()),
			register: (list) => {
				lists.add(list);
				return () => lists.delete(list);
			},
		}),
		content: fromMarkdown(post?.bodyMd ?? ""),
		editorProps: {
			attributes: {
				id: "post-body",
				role: "textbox",
				"aria-multiline": "true",
				"aria-labelledby": "post-body-label",
				"aria-describedby": "post-body-error",
				class: `${mount.dataset.prose ?? ""} min-h-80 p-4`,
			},
		},
	});

	// The headline only counts as missing once the admin has been there, or
	// for a post that already had one.
	let titleTouched = Boolean(post);
	const covers = coversPicker(view, urls, post?.covers ?? [], upload, () =>
		changed(),
	);
	const draft = (): Draft => ({
		title: title.value,
		description: description.value,
		bodyMd: toMarkdown(editor.getJSON()),
		covers: covers.list.photos(),
	});

	const showErrors = (errors: FieldErrors) => {
		fieldError(title, titleTouched ? errors.title : undefined);
		fieldError(description, errors.description);
		// A missing description shows beside its photo until publishing is
		// held back; anything else (the post is too long) shows at once.
		const body =
			showPhotoProblems || !errors.bodyMd?.startsWith("Describe ")
				? errors.bodyMd
				: undefined;
		bodyError.textContent = body ?? "";
		bodyError.hidden = !body;
		el("#post-body", view).toggleAttribute("aria-invalid", Boolean(body));
	};

	let retry: ReturnType<typeof setTimeout> | undefined;
	let isNew = !post;
	let postId = post?.id ?? null;
	const deleteRow = el("[data-delete-row]", view);
	const deleteError = el("[data-delete-error]", view);
	const deleteButton = el<HTMLButtonElement>("[data-delete]", view);
	const previewToggle = el<HTMLButtonElement>("[data-preview-toggle]", view);
	deleteRow.hidden = !postId;
	deleteError.hidden = true;
	deleteButton.disabled = false;
	previewToggle.hidden = false;
	const saver = new Autosave({
		api,
		post: post ? { id: post.id, etag } : null,
		onCreated: (newId) => {
			isNew = false;
			postId = newId;
			deleteRow.hidden = false;
			previewToggle.hidden = false;
			publishing.render();
			heading.textContent = "Edit post";
			document.title = "Edit post · Club admin";
			onCreated(newId);
		},
		onStatus: (status: SaveStatus) => {
			clearTimeout(retry);
			switch (status.kind) {
				case "saving":
					statusLine.textContent = "Saving…";
					break;
				case "saved":
					statusLine.textContent = `Saved ${london.format(status.at)}`;
					break;
				case "invalid":
					showErrors(status.fields);
					statusLine.textContent = invalidMessage(status.fields);
					break;
				case "failed":
					statusLine.textContent = "Not saved. We'll try again in a moment.";
					retry = setTimeout(() => void saver.flush(), 10_000);
					break;
				case "conflict":
					statusLine.textContent = "Not saved";
					conflict.hidden = false;
					break;
			}
		},
	});

	// What the status line says when a save is held back.
	const invalidMessage = (fields: FieldErrors) => {
		if (isNew && fields.title === "Add a headline")
			return "Add a headline to save";
		// Only when every problem is a missing description: a description
		// that's too long, or a post that's too long, is something else.
		const describeOnly = Object.entries(fields).every(
			([f, message]) =>
				(f === "covers" || f === "bodyMd") && message?.startsWith("Describe "),
		);
		if (describeOnly) return "Describe every photo to save";
		return "Not saved. Check the highlighted fields.";
	};

	const publishing = publisher(view, api, {
		id: () => postId,
		status: post?.status ?? "draft",
		slug: post?.slug ?? null,
		setVersion: (etag) => saver.setVersion(etag),
		// Saved, and nothing to fix, before anything goes on the website.
		ready: async () => {
			const errors = validateDraft(draft());
			if (Object.keys(errors).length > 0) {
				titleTouched = true;
				showPhotoProblems = true;
				for (const list of [covers.list, ...lists]) list.touchAll();
				showErrors(errors);
				publishing.blocked("Fix the highlighted fields, then publish.");
				return false;
			}
			clearTimeout(retry);
			await saver.flush();
			if (saver.hasUnsavedChanges()) {
				publishing.blocked(
					"The post isn't saved yet, so it can't be published. Check your connection, then try again.",
				);
				return false;
			}
			return true;
		},
	});

	const changed = () => {
		const d = draft();
		showErrors(validateDraft(d));
		saver.update(d);
	};
	const onTitle = () => {
		titleTouched = true;
		changed();
	};
	title.addEventListener("input", onTitle);
	description.addEventListener("input", changed);
	editor.on("update", changed);

	const stopToolbar = toolbar(view, editor, upload, bodyRoom);
	const stopPreview = previewer(view, form, () => ({
		draft: draft(),
		urls,
	}));

	// Deleting acts at once; the list then offers Undo. Changes are saved
	// first, so Undo brings them back too.
	const onDelete = async () => {
		if (!postId) return;
		deleteButton.disabled = true;
		deleteError.hidden = true;
		clearTimeout(retry);
		await saver.flush();
		let ok = false;
		try {
			const res = await api(`/api/admin/posts/${encodeURIComponent(postId)}`, {
				method: "DELETE",
			});
			if (res.status === 403) throw new Forbidden();
			ok = res.ok;
		} catch (err) {
			if (err instanceof Forbidden) throw err;
		}
		if (!ok) {
			deleteButton.disabled = false;
			deleteError.hidden = false;
			return;
		}
		onDeleted(postId);
	};
	deleteButton.addEventListener("click", onDelete);

	const warn = (e: BeforeUnloadEvent) => {
		if (saver.hasUnsavedChanges()) e.preventDefault();
	};
	addEventListener("beforeunload", warn);

	return {
		async leave() {
			clearTimeout(retry);
			await saver.flush();
			title.removeEventListener("input", onTitle);
			description.removeEventListener("input", changed);
			removeEventListener("beforeunload", warn);
			stopToolbar();
			stopPreview();
			publishing.stop();
			deleteButton.removeEventListener("click", onDelete);
			covers.stop();
			editor.destroy();
			for (const url of chosen) URL.revokeObjectURL(url);
		},
	};
}

// The cover photos: one shows at the top of the post, two or more as a
// slideshow. New ones upload straight to Cloud Storage and wait for a
// description.
function coversPicker(
	view: HTMLElement,
	urls: ReadonlyMap<string, string>,
	initial: Photo[],
	upload: Uploader,
	onChange: () => void,
) {
	const box = el("[data-covers]", view);
	const file = el<HTMLInputElement>("[data-covers-file]", box);
	const addLabel = el("[data-covers-add-label]", box);
	const status = el("[data-covers-status]", box);
	const label = (count: number) => {
		addLabel.textContent = count
			? "Add more cover photos"
			: "Add a cover photo";
	};
	const list = new PhotoList(initial, {
		list: el("[data-covers-list]", box),
		urls,
		noun: "cover photo",
		onChange: (photos) => {
			label(photos.length);
			onChange();
		},
		focusWhenEmpty: () => file.focus(),
	});
	label(initial.length);
	say(status, "");

	const onFile = async () => {
		const files = [...(file.files ?? [])];
		file.value = "";
		if (!files.length) return;
		file.disabled = true;
		try {
			const added = await upload(files, status, {
				left: limits.covers - list.photos().length,
				full: `A post can have up to ${limits.covers} cover photos, so not all of them were added`,
			});
			if (added.length) list.add(added);
		} finally {
			file.disabled = false;
		}
	};
	file.addEventListener("change", onFile);

	return {
		list,
		stop: () => file.removeEventListener("change", onFile),
	};
}

// The Preview button: swaps the form for the post as members will see it,
// unsaved changes included, rendered by the site's own Markdown pipeline
// (so it's sanitised the same way). A post without a cover shows the club
// photo, as on the site; one with several shows them as a slideshow.
function previewer(
	view: HTMLElement,
	form: HTMLElement,
	current: () => { draft: Draft; urls: ReadonlyMap<string, string> },
): () => void {
	const toggle = el<HTMLButtonElement>("[data-preview-toggle]", view);
	const label = el("[data-preview-label]", toggle);
	const panel = el("[data-preview]", view);
	const cover = el<HTMLImageElement>("[data-preview-cover]", panel);
	const slideshow = el("[data-preview-slideshow]", panel);
	let showing = false;

	const show = async (on: boolean) => {
		showing = on;
		if (on) {
			const { draft, urls } = current();
			el("[data-preview-title]", panel).textContent = draft.title.trim();
			const description = el("[data-preview-description]", panel);
			description.textContent = draft.description.trim();
			description.hidden = !draft.description.trim();
			// Covers that can't be shown are left out, as the site would fail
			// rather than show them broken.
			const shown = draft.covers.flatMap(({ key, alt }) => {
				const src = urls.get(key);
				return src ? [{ src, alt }] : [];
			});
			const [first] = shown;
			cover.src = first?.src ?? cover.dataset.default ?? "";
			cover.alt = first?.alt ?? "";
			cover.hidden = shown.length > 1;
			slideshow.hidden = shown.length < 2;
			// The descriptions are escaped by carouselHtml, and renderPost's
			// output is sanitised, so setting them as HTML is safe.
			slideshow.innerHTML =
				shown.length > 1 ? carouselHtml(shown, "cover") : "";
			el("[data-preview-body]", panel).innerHTML = await renderPost(
				draft.bodyMd,
				{ images: Object.fromEntries(urls) },
			);
			enhanceCarousels(panel);
		}
		panel.hidden = !on;
		form.hidden = on;
		label.textContent = on ? "Back to editing" : "Preview";
		for (const icon of toggle.querySelectorAll<SVGElement>("[data-when]")) {
			icon.toggleAttribute(
				"hidden",
				icon.dataset.when !== (on ? "previewing" : "editing"),
			);
		}
	};
	const onToggle = () => void show(!showing);
	toggle.addEventListener("click", onToggle);
	void show(false);
	return () => {
		toggle.removeEventListener("click", onToggle);
		panel.hidden = true;
	};
}

// The formatting buttons, their pressed states, the Link form, and adding
// photos where the cursor is.
function toolbar(
	view: HTMLElement,
	editor: Editor,
	upload: Uploader,
	room: () => { left: number; full: string },
): () => void {
	const buttons = [...view.querySelectorAll<HTMLButtonElement>("[data-tool]")];
	const linkForm = el("[data-link-form]", view);
	const linkInput = el<HTMLInputElement>("#post-link", view);
	const photoFile = el<HTMLInputElement>("[data-body-photo-file]", view);
	const photoStatus = el("[data-body-photo-status]", view);
	say(photoStatus, "");

	const onPhotoFile = async () => {
		const files = [...(photoFile.files ?? [])];
		photoFile.value = "";
		if (!files.length) return;
		const photos = await upload(files, photoStatus, room());
		const [first] = photos;
		// The admin may have left the post while it uploaded.
		if (!first || editor.isDestroyed) return;
		// No focus() on the editor: it hands focus back to the text a moment
		// later, taking it from the description field below.
		editor.commands.insertPhotos(photos);
		// Straight to describing the first new photo.
		view
			.querySelector<HTMLInputElement>(
				`[data-photo-key="${CSS.escape(first.key)}"] input`,
			)
			?.focus();
	};

	const commands: Record<string, () => void> = {
		h2: () => editor.chain().focus().toggleHeading({ level: 2 }).run(),
		h3: () => editor.chain().focus().toggleHeading({ level: 3 }).run(),
		bold: () => editor.chain().focus().toggleBold().run(),
		italic: () => editor.chain().focus().toggleItalic().run(),
		bulletList: () => editor.chain().focus().toggleBulletList().run(),
		orderedList: () => editor.chain().focus().toggleOrderedList().run(),
		quote: () => editor.chain().focus().toggleBlockquote().run(),
		link: () => openLink(),
		photo: () => photoFile.click(),
	};
	const isActive: Record<string, () => boolean> = {
		h2: () => editor.isActive("heading", { level: 2 }),
		h3: () => editor.isActive("heading", { level: 3 }),
		bold: () => editor.isActive("bold"),
		italic: () => editor.isActive("italic"),
		link: () => editor.isActive("link"),
		bulletList: () => editor.isActive("bulletList"),
		orderedList: () => editor.isActive("orderedList"),
		quote: () => editor.isActive("blockquote"),
	};

	const refresh = () => {
		for (const b of buttons) {
			const active = isActive[b.dataset.tool ?? ""]?.() ?? false;
			b.setAttribute("aria-pressed", String(active));
		}
	};

	const openLink = () => {
		linkForm.hidden = false;
		linkInput.value = editor.getAttributes("link").href ?? "";
		fieldError(linkInput, undefined);
		el("[data-link-remove]", linkForm).hidden = !editor.isActive("link");
		linkInput.focus();
	};
	const closeLink = () => {
		linkForm.hidden = true;
		editor.commands.focus();
	};
	const addLink = () => {
		const href = linkAddress(linkInput.value);
		if (!href) {
			fieldError(
				linkInput,
				"Enter a web address, like example.org, or an email address",
			);
			return;
		}
		const chain = editor.chain().focus();
		if (editor.state.selection.empty && !editor.isActive("link")) {
			chain
				.insertContent({
					type: "text",
					text: linkInput.value.trim(),
					marks: [{ type: "link", attrs: { href } }],
				})
				.run();
		} else {
			chain.extendMarkRange("link").setLink({ href }).run();
		}
		linkForm.hidden = true;
	};
	const removeLink = () => {
		editor.chain().focus().extendMarkRange("link").unsetLink().run();
		linkForm.hidden = true;
	};

	const onClick = (e: Event) => {
		const button = (e.target as Element).closest<HTMLButtonElement>(
			"[data-tool]",
		);
		if (button) commands[button.dataset.tool ?? ""]?.();
		if ((e.target as Element).closest("[data-link-add]")) addLink();
		if ((e.target as Element).closest("[data-link-remove]")) removeLink();
		if ((e.target as Element).closest("[data-link-cancel]")) closeLink();
	};
	const onKey = (e: KeyboardEvent) => {
		if (e.target !== linkInput) return;
		if (e.key === "Enter") {
			e.preventDefault();
			addLink();
		} else if (e.key === "Escape") {
			closeLink();
		}
	};

	// A pointer press on a formatting button mustn't take focus from the
	// post, or the next keystrokes go to the button. (Keyboard users still
	// reach the buttons with Tab; the command then hands focus back.)
	const keepFocus = (e: MouseEvent) => {
		const tool = (e.target as Element).closest<HTMLElement>("[data-tool]");
		if (tool && tool.dataset.tool !== "link") e.preventDefault();
	};

	view.addEventListener("mousedown", keepFocus);
	view.addEventListener("click", onClick);
	view.addEventListener("keydown", onKey);
	photoFile.addEventListener("change", onPhotoFile);
	editor.on("transaction", refresh);
	linkForm.hidden = true;
	refresh();
	return () => {
		view.removeEventListener("mousedown", keepFocus);
		view.removeEventListener("click", onClick);
		view.removeEventListener("keydown", onKey);
		photoFile.removeEventListener("change", onPhotoFile);
	};
}
