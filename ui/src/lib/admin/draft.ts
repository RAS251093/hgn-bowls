// A post as the editor saves it (the API's Draft), and the same checks the
// API makes, so problems show beside the field as the admin types.

/** An uploaded photo: its object name in Cloud Storage and its description. */
export interface Photo {
	key: string;
	alt: string;
}

export interface Draft {
	title: string;
	description: string;
	bodyMd: string;
	/**
	 * The photos at the top of the post, in order: one shows on its own,
	 * two or more as a slideshow. Empty means the club's default photo.
	 */
	covers: Photo[];
}

/** Field name (as the API names it) to what to do about it. */
export type FieldErrors = Partial<Record<keyof Draft, string>>;

// The API's limits (api/posts/post.go), counted in characters.
export const limits = {
	title: 120,
	description: 300,
	alt: 300,
	covers: 10,
	bodyPhotos: 50,
};

const length = (s: string) => [...s].length;

// An image as the editor writes it, ![alt](key): the API reads it the same way.
const markdownImage = /!\[((?:\\.|[^\\\]])*)\]\(([^()\s]*)\)/g;

/** The uploaded photos in a post's Markdown, in order (as BodyPhotos in the API). */
export function bodyPhotos(markdown: string): Photo[] {
	return [...markdown.matchAll(markdownImage)]
		.filter((m) => (m[2] ?? "").startsWith("posts/"))
		.map((m) => ({
			key: m[2] ?? "",
			alt: (m[1] ?? "").replace(/\\([!-/:-@[-`{-~])/g, "$1").trim(),
		}));
}

/** What to fix first in a list of photos, or undefined if nothing. */
function photoProblem(
	photos: Photo[],
	most: number,
	name: (n: number) => string,
): string | undefined {
	if (photos.length > most) return `Use ${most} photos or fewer`;
	for (const [i, { alt }] of photos.entries()) {
		const a = alt.trim();
		if (!a) return `Describe ${name(i + 1)} for people who can't see it`;
		if (length(a) > limits.alt)
			return `Keep the description of ${name(i + 1)} to ${limits.alt} characters or fewer`;
	}
	return undefined;
}

export function validateDraft(d: Draft): FieldErrors {
	const errors: FieldErrors = {};
	const title = d.title.trim();
	if (!title) errors.title = "Add a headline";
	else if (length(title) > limits.title)
		errors.title = `Keep the headline to ${limits.title} characters or fewer`;
	if (length(d.description.trim()) > limits.description)
		errors.description = `Keep the description to ${limits.description} characters or fewer`;
	const covers = photoProblem(d.covers, limits.covers, (n) =>
		d.covers.length === 1 ? "the cover photo" : `cover photo ${n}`,
	);
	if (covers) errors.covers = covers;
	const body = photoProblem(
		bodyPhotos(d.bodyMd),
		limits.bodyPhotos,
		(n) => `photo ${n} in the post`,
	);
	if (body) errors.bodyMd = body;
	return errors;
}

/** A description's own problem, for showing beside its field. */
export function altProblem(alt: string): string | undefined {
	const a = alt.trim();
	if (!a) return "Describe the photo for people who can't see it";
	if (length(a) > limits.alt)
		return `Keep the description to ${limits.alt} characters or fewer`;
	return undefined;
}
