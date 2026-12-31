# Carousel

`src/components/ui/Carousel.astro` shows two or more photos one at a time, in a 16:9 frame: a post's cover photos, or a block of photos inside a post. `src/components/ui/PostPhotos.astro` picks for a post body: one photo shows on its own, whole and at its own shape; two or more become a Carousel.

```astro
<Carousel variant="cover" eager photos={covers} sizes="(min-width: 1048px) 1000px, 100vw" />

<Prose>
  <p>…</p>
  <PostPhotos photos={[{ src: photo, alt: "Two members bowling on a sunny afternoon" }]} />
</Prose>
```

**Props:** `photos` (`{ src, alt }[]`, where `src` is `ImageMetadata` or a remote URL downloaded and resized at build), `variant` (`cover` crops each photo to fill the frame, like a single cover; `body`, the default, shows each photo whole on `bg-secondary`), `eager` (load the first photo straight away, at high priority: only for a slideshow at the top of the page) and `sizes`.
- Nothing moves by itself. Photos change only when someone swipes, scrolls or presses a button.
- Without JavaScript it's a row of photos that scrolls sideways and snaps to each one, with the scrollbar as the way to move. `enhanceCarousels()` (in `carousel.ts`) adds the **Previous photo** and **Next photo** buttons and the "Photo 2 of 5" line under the photo, and hides the scrollbar. Add it in the page's script.
- The buttons are outline, square and icon-only with an `aria-label` and a tooltip. They wrap round at each end, so neither is ever disabled and focus never drops.
- The slideshow is a `group` with the role description "carousel"; each photo is a `group` labelled "2 of 5". The position line is a polite live region. Every photo needs its own alt text.
- Controls sit under the photo, never over it: no overlays on the club's photos.
- `photosElement` and `carouselElement` in `carousel.ts` build the same markup for the admin preview, which can't resize photos.
