import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { postParts, renderPost } from "./markdown.ts";

describe("renderPost", () => {
	test("renders the editor's Markdown", async () => {
		const html = await renderPost(
			"Hello **members**.\n\n## Results\n\n- Won 5-2\n- [Report](https://example.org/r)",
		);
		assert.match(html, /<p>Hello <strong>members<\/strong>\.<\/p>/);
		assert.match(html, /<h2>Results<\/h2>/);
		assert.match(html, /<li>Won 5-2<\/li>/);
		assert.match(html, /<a href="https:\/\/example\.org\/r">Report<\/a>/);
	});

	test("the post title is the page's only h1, so a body h1 becomes h2", async () => {
		const html = await renderPost("# Big news\n\n### Detail");
		assert.match(html, /<h2>Big news<\/h2>/);
		assert.match(html, /<h3>Detail<\/h3>/);
		assert.doesNotMatch(html, /<h1/);
	});

	// Screen reader users jump between headings, so levels mustn't skip.
	// Both imported posts did: h3 straight after the title, h5 after an h2.
	test("headings never skip a level", async () => {
		const html = await renderPost(
			"### Indoor courses\n\n#### Who\n\n## AGM\n\n##### To register\n\n### Maintenance",
		);
		const levels = [...html.matchAll(/<(h\d)>([^<]+)</g)].map(
			(m) => `${m[1]} ${m[2]}`,
		);
		assert.deepEqual(levels, [
			"h2 Indoor courses",
			"h3 Who",
			"h2 AGM",
			"h3 To register",
			"h3 Maintenance",
		]);
	});

	test("a pasted address becomes a link", async () => {
		const html = await renderPost(
			"Watch it here: https://youtu.be/LegryDpTHXo",
		);
		assert.match(
			html,
			/<a href="https:\/\/youtu\.be\/LegryDpTHXo">https:\/\/youtu\.be\/LegryDpTHXo<\/a>/,
		);
	});

	test("tables and strikethrough render", async () => {
		const html = await renderPost(
			"~~Cancelled~~ Moved to Sunday\n\n| Team | Score |\n| --- | --- |\n| Home | 21 |",
		);
		assert.match(html, /<del>Cancelled<\/del>/);
		assert.match(html, /<table>/);
		assert.match(html, /<td>21<\/td>/);
	});

	const attacks: { name: string; md: string; banned: RegExp }[] = [
		{
			name: "a script tag",
			md: "Hi <script>alert(1)</script>",
			banned: /<script|alert\(1\)<\/script/,
		},
		{
			name: "an inline handler",
			md: '<img src="x" onerror="alert(1)">',
			banned: /onerror/,
		},
		{
			name: "an iframe",
			md: '<iframe src="https://evil.example"></iframe>',
			banned: /<iframe/,
		},
		{
			name: "a javascript: link",
			md: "[click](javascript:alert(1))",
			banned: /javascript:/,
		},
		{
			name: "a style attribute",
			md: '<p style="position:fixed">x</p>',
			banned: /style=/,
		},
	];
	for (const a of attacks) {
		test(`removes ${a.name}`, async () => {
			assert.doesNotMatch(await renderPost(a.md), a.banned);
		});
	}
});

describe("photos", () => {
	const images = {
		"posts/a.jpg": "https://storage.googleapis.com/b/a.jpg?sig",
		"posts/b.jpg": "https://storage.googleapis.com/b/b.jpg?sig",
		"posts/c.jpg": "https://storage.googleapis.com/b/c.jpg?sig",
	};

	test("a photo on its own lines is a block of one; several in a row are one slideshow", async () => {
		const parts = await postParts(
			"Intro.\n\n![The green](posts/a.jpg)\n\nMiddle.\n\n![One](posts/b.jpg)\n![Two \\[x\\]](posts/c.jpg)\n\nEnd.",
			{ images },
		);
		assert.deepEqual(parts, [
			{ type: "html", html: "<p>Intro.</p>\n" },
			{
				type: "photos",
				photos: [{ src: images["posts/a.jpg"], alt: "The green" }],
			},
			{ type: "html", html: "\n<p>Middle.</p>\n" },
			{
				type: "photos",
				photos: [
					{ src: images["posts/b.jpg"], alt: "One" },
					{ src: images["posts/c.jpg"], alt: "Two [x]" },
				],
			},
			{ type: "html", html: "\n<p>End.</p>" },
		]);
	});

	test("a photo the API gave no link for is left out, not shown broken", async () => {
		const parts = await postParts(
			"![Gone](posts/gone.jpg)\n\n![Kept](posts/a.jpg)\n![Gone too](posts/gone2.jpg)",
			{ images },
		);
		assert.deepEqual(parts, [
			{
				type: "photos",
				photos: [{ src: images["posts/a.jpg"], alt: "Kept" }],
			},
		]);
	});

	// Its link only lasts an hour, so it can't be written into the page.
	test("an uploaded photo outside a photo block is dropped, not linked", async () => {
		const html = await renderPost(
			"- item one\n\n  ![A](posts/a.jpg)\n\n> q\n>\n> ![B](posts/b.jpg)\n\nText ![C](posts/c.jpg) here.\n\n[![D](posts/a.jpg)](https://example.org)",
			{ images },
		);
		assert.doesNotMatch(html, /storage\.googleapis\.com/);
		assert.doesNotMatch(html, /<img/);
		assert.match(html, /item one/);
		assert.match(html, /Text {2}here\./);
	});

	test("old images from elsewhere stay as they were", async () => {
		const html = await renderPost("![Old](https://example.org/old.jpg)", {
			images,
		});
		assert.match(
			html,
			/<p><img src="https:\/\/example\.org\/old\.jpg" alt="Old"><\/p>/,
		);
	});

	test("the preview shows one photo as a figure and several as a slideshow", async () => {
		const html = await renderPost(
			"![The green](posts/a.jpg)\n\nText.\n\n![One](posts/b.jpg)\n![Two](posts/c.jpg)",
			{ images },
		);
		assert.match(
			html,
			/<figure[^>]*><img src="[^"]+a\.jpg[^"]*" alt="The green"/,
		);
		assert.match(
			html,
			/data-carousel="" role="group" aria-roledescription="carousel"/,
		);
		assert.match(html, /aria-label="2 of 2"/);
	});

	test("a photo's link can't be set from the post", async () => {
		const html = await renderPost(
			'![x](posts/a.jpg "title")\n\n<img src="posts/b.jpg" onerror="alert(1)">',
			{ images },
		);
		assert.doesNotMatch(html, /onerror/);
	});
});
