// A list of uploaded photos being edited: each shows its picture, a field
// to describe it, and buttons to move or remove it. The cover photos and
// each block of photos in the post use it. Rows come from the page's
// <template data-photo-item>, so they're built from the same Field and
// Button components as the rest of the editor.
import { el, template } from "./dom.ts";
import { altProblem, type Photo } from "./draft.ts";

export interface PhotoListOptions {
	/** Where the rows go. */
	list: HTMLElement;
	/** Links to show each photo by, by key: signed links, or a just-chosen file. */
	urls: ReadonlyMap<string, string>;
	/** What each photo is called in its label, e.g. "cover photo" or "photo". */
	noun: string;
	/** Called after every change, with the photos as they now are. */
	onChange: (photos: Photo[]) => void;
	/** Where focus goes when the last photo is removed. */
	focusWhenEmpty?: () => void;
}

interface Row {
	photo: Photo;
	li: HTMLElement;
	alt: HTMLInputElement;
	/** Whether to show the description's problem yet: after leaving the field once. */
	touched: boolean;
}

let nextId = 0;

export class PhotoList {
	private rows: Row[] = [];
	private readonly options: PhotoListOptions;

	constructor(photos: Photo[], options: PhotoListOptions) {
		this.options = options;
		this.set(photos);
	}

	/** The photos, in order. */
	photos(): Photo[] {
		return this.rows.map((r) => ({ ...r.photo }));
	}

	/** Shows these photos, replacing what's there (when they changed elsewhere, as on undo). */
	set(photos: Photo[]): void {
		const touched = new Map(this.rows.map((r) => [r.photo.key, r.touched]));
		this.rows = photos.map((p) =>
			this.row({ ...p }, touched.get(p.key) ?? Boolean(p.alt)),
		);
		this.render();
	}

	/** Adds photos at the end and puts the cursor in the first one's description. */
	add(photos: Photo[]): void {
		const added = photos.map((p) => this.row({ ...p }, false));
		this.rows.push(...added);
		this.render();
		this.changed();
		added[0]?.alt.focus();
	}

	/** Shows every description's problem, as when publishing is held back. */
	touchAll(): void {
		for (const r of this.rows) r.touched = true;
		this.showErrors();
	}

	private changed() {
		this.showErrors();
		this.options.onChange(this.photos());
	}

	private row(photo: Photo, touched: boolean): Row {
		const fragment = template("[data-photo-item]");
		const li = el("[data-photo-row]", fragment);
		const alt = el<HTMLInputElement>("input", li);
		const row: Row = { photo, li, alt, touched };

		// Field's ids must be unique on the page.
		const id = `photo-alt-${++nextId}`;
		el<HTMLLabelElement>("label", li).htmlFor = id;
		const error = el("[data-field-error]", li);
		error.id = `${id}-error`;
		alt.id = id;
		alt.setAttribute("aria-describedby", error.id);
		alt.value = photo.alt;
		li.dataset.photoKey = photo.key;

		const image = el<HTMLImageElement>("[data-photo-image]", li);
		const unavailable = el("[data-photo-unavailable]", li);
		const cantShow = () => {
			image.hidden = true;
			unavailable.hidden = false;
		};
		const src = this.options.urls.get(photo.key);
		if (src) {
			image.src = src;
			image.addEventListener("error", cantShow, { once: true });
		} else {
			cantShow();
		}

		alt.addEventListener("input", () => {
			row.photo.alt = alt.value;
			this.changed();
		});
		alt.addEventListener("blur", () => {
			row.touched = true;
			this.showErrors();
		});
		const earlier = el<HTMLButtonElement>("[data-photo-earlier]", li);
		const later = el<HTMLButtonElement>("[data-photo-later]", li);
		earlier.addEventListener("click", () => this.move(row, -1, earlier, later));
		later.addEventListener("click", () => this.move(row, 1, later, earlier));
		el("[data-photo-remove]", li).addEventListener("click", () =>
			this.remove(row),
		);
		return row;
	}

	private move(
		row: Row,
		by: -1 | 1,
		pressed: HTMLButtonElement,
		other: HTMLButtonElement,
	) {
		const from = this.rows.indexOf(row);
		const to = from + by;
		if (to < 0 || to >= this.rows.length) return;
		this.rows.splice(from, 1);
		this.rows.splice(to, 0, row);
		this.render();
		this.changed();
		// Moving to the top or bottom disables the button just pressed.
		(pressed.disabled ? other : pressed).focus();
	}

	private remove(row: Row) {
		const i = this.rows.indexOf(row);
		this.rows.splice(i, 1);
		row.li.remove();
		this.render();
		this.changed();
		const next = this.rows[i] ?? this.rows[i - 1];
		if (next) el<HTMLButtonElement>("[data-photo-remove]", next.li).focus();
		else this.options.focusWhenEmpty?.();
	}

	private render() {
		const { list, noun } = this.options;
		const many = this.rows.length > 1;
		this.rows.forEach((row, i) => {
			el("label", row.li).textContent = many
				? `Describe ${noun} ${i + 1}`
				: `Describe the ${noun}`;
			el<HTMLImageElement>("[data-photo-image]", row.li).alt = "";
			const earlier = el<HTMLButtonElement>("[data-photo-earlier]", row.li);
			const later = el<HTMLButtonElement>("[data-photo-later]", row.li);
			earlier.hidden = later.hidden = !many;
			earlier.disabled = i === 0;
			later.disabled = i === this.rows.length - 1;
		});
		// Only rows out of place move: moving a row drops focus inside it,
		// which move() puts back.
		this.rows.forEach((row, i) => {
			if (list.children[i] !== row.li)
				list.insertBefore(row.li, list.children[i] ?? null);
		});
		for (const extra of [...list.children].slice(this.rows.length))
			extra.remove();
		list.hidden = this.rows.length === 0;
		this.showErrors();
	}

	private showErrors() {
		for (const row of this.rows) {
			const message = row.touched ? altProblem(row.alt.value) : undefined;
			if (message) row.alt.setAttribute("aria-invalid", "true");
			else row.alt.removeAttribute("aria-invalid");
			const box = el("[data-field-error]", row.li);
			box.hidden = !message;
			el("[data-message]", box).textContent = message ?? "";
		}
	}
}
