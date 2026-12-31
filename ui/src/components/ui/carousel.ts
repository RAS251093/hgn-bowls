// The photo slideshow (Carousel.astro on the site; the admin preview builds
// the same markup with photosElement). Without JavaScript it's a row of
// photos that scrolls sideways and snaps to each one; enhanceCarousels adds
// the previous and next buttons and the "Photo 2 of 5" line. Guide:
// design-system/components/Carousel.md
import type { Element, ElementContent } from "hast";

export const carouselClass = {
	root: "flex flex-col gap-3",
	track:
		"flex snap-x snap-mandatory overflow-x-auto overscroll-x-contain rounded-lg bg-secondary motion-safe:scroll-smooth data-enhanced:scrollbar-none",
	slide: "w-full shrink-0 snap-start",
	/** Covers fill the frame, as a single cover does; body photos show whole. */
	image: {
		cover: "block aspect-video w-full object-cover",
		body: "block aspect-video w-full object-contain",
	},
	controls: "flex items-center justify-between gap-4",
	status: "m-0 text-body-sm text-muted-foreground",
	buttons: "flex gap-2",
	// Button.astro's outline, small and square, for the icon-only arrows.
	button:
		"inline-flex size-11 cursor-pointer items-center justify-center rounded-md border-control border-primary bg-transparent text-primary transition-colors duration-120 hover:bg-secondary active:translate-y-px [&_svg]:size-5",
};

/** A body photo on its own: shown whole, at its own shape. */
export const figureClass = {
	root: "flex flex-col",
	image: "block h-auto w-full rounded-lg bg-secondary",
};

export interface Slide {
	src: string;
	alt: string;
}

const el = (
	tagName: string,
	properties: Element["properties"],
	children: ElementContent[] = [],
): Element => ({ type: "element", tagName, properties, children });

const split = (classes: string) => classes.split(" ");

/**
 * Body photos as HTML (hast): one photo is a figure, more a slideshow. The
 * site renders the same thing with Picture, so this is for the preview.
 */
export function photosElement(photos: Slide[]): Element {
	if (photos.length !== 1) return carouselElement(photos, "body");
	const [{ src, alt }] = photos as [Slide];
	return el("figure", { className: split(figureClass.root) }, [
		el("img", { src, alt, className: split(figureClass.image) }),
	]);
}

/** A slideshow as HTML (hast), as Carousel.astro renders it, for the preview. */
export function carouselElement(
	photos: Slide[],
	variant: keyof typeof carouselClass.image,
): Element {
	return el(
		"div",
		{
			className: split(carouselClass.root),
			dataCarousel: "",
			role: "group",
			ariaRoledescription: "carousel",
			ariaLabel: "Photos",
		},
		[
			el(
				"div",
				{
					className: split(carouselClass.track),
					dataCarouselTrack: "",
					tabIndex: 0,
					role: "group",
					ariaLabel: `${photos.length} photos, scroll sideways to see them all`,
				},
				photos.map(({ src, alt }, i) =>
					el(
						"div",
						{
							className: split(carouselClass.slide),
							role: "group",
							ariaRoledescription: "slide",
							ariaLabel: `${i + 1} of ${photos.length}`,
						},
						[
							el("img", {
								src,
								alt,
								loading: i === 0 ? "eager" : "lazy",
								className: split(carouselClass.image[variant]),
							}),
						],
					),
				),
			),
		],
	);
}

// Lucide chevron-left and chevron-right, outlined.
function chevron(points: string): SVGSVGElement {
	const ns = "http://www.w3.org/2000/svg";
	const svg = document.createElementNS(ns, "svg");
	for (const [k, v] of Object.entries({
		width: "20",
		height: "20",
		viewBox: "0 0 24 24",
		fill: "none",
		stroke: "currentColor",
		"stroke-width": "2",
		"stroke-linecap": "round",
		"stroke-linejoin": "round",
		"aria-hidden": "true",
	}))
		svg.setAttribute(k, v);
	const line = document.createElementNS(ns, "path");
	line.setAttribute("d", points);
	svg.append(line);
	return svg;
}

/**
 * Adds the buttons and the position line to every slideshow in root that
 * doesn't have them yet. The buttons wrap round at each end, so neither is
 * ever disabled (which would drop keyboard focus).
 */
export function enhanceCarousels(root: ParentNode = document): void {
	for (const carousel of root.querySelectorAll<HTMLElement>(
		"[data-carousel]:not([data-enhanced])",
	)) {
		const track = carousel.querySelector<HTMLElement>("[data-carousel-track]");
		const count = track?.children.length ?? 0;
		if (!track || count < 2) continue;
		carousel.dataset.enhanced = "";
		track.dataset.enhanced = "";

		const status = document.createElement("p");
		status.className = carouselClass.status;
		status.setAttribute("aria-live", "polite");
		const button = (label: string, icon: string) => {
			const b = document.createElement("button");
			b.type = "button";
			b.className = carouselClass.button;
			b.setAttribute("aria-label", label);
			b.title = label;
			b.append(chevron(icon));
			return b;
		};
		const previous = button("Previous photo", "m15 18-6-6 6-6");
		const next = button("Next photo", "m9 18 6-6-6-6");
		const buttons = document.createElement("div");
		buttons.className = carouselClass.buttons;
		buttons.append(previous, next);
		const controls = document.createElement("div");
		controls.className = carouselClass.controls;
		controls.append(status, buttons);
		carousel.append(controls);

		const current = () =>
			Math.min(
				count - 1,
				Math.max(0, Math.round(track.scrollLeft / (track.clientWidth || 1))),
			);
		const show = (i: number) => {
			const target = (i + count) % count;
			track.scrollTo({ left: target * track.clientWidth });
		};
		let shown = -1;
		const update = () => {
			const i = current();
			if (i === shown) return;
			shown = i;
			status.textContent = `Photo ${i + 1} of ${count}`;
		};
		let frame = 0;
		track.addEventListener(
			"scroll",
			() => {
				cancelAnimationFrame(frame);
				frame = requestAnimationFrame(update);
			},
			{ passive: true },
		);
		previous.addEventListener("click", () => show(current() - 1));
		next.addEventListener("click", () => show(current() + 1));
		update();
	}
}
