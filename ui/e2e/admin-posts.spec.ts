import { expect, type Page, test } from "@playwright/test";
import { stubAuth0, stubPosts } from "./support/admin";

// The admin home is the list of news posts, read from GET /api/admin/posts
// (most recently changed first) once the admin is signed in.

const posts = [
	{
		id: "01DRAFT",
		title: "Winter league fixtures",
		status: "draft",
		publishedAt: null,
		updatedAt: "2026-10-29T18:05:00.000000Z",
		covers: [],
	},
	{
		id: "01LIVE",
		title: "Opening day on the green",
		status: "published",
		publishedAt: "2025-04-05T09:00:00.000000Z",
		updatedAt: "2025-04-05T09:00:00.000000Z",
		covers: [
			{ key: "posts/01COVER.jpg", alt: "The green" },
			{ key: "posts/01MORE.jpg", alt: "The clubhouse" },
		],
		imageUrls: {
			"posts/01COVER.jpg": "https://storage.test/posts/01COVER.jpg?sig",
			"posts/01MORE.jpg": "https://storage.test/posts/01MORE.jpg?sig",
		} as Record<string, string> | undefined,
	},
];

// Answers GET /api/admin/posts/<id> with that post from the list.
async function stubPost(page: Page) {
	await page.route("https://api.test/api/admin/posts/*", (route) => {
		const id = new URL(route.request().url()).pathname.split("/").pop();
		const post = posts.find((p) => p.id === id);
		return route.fulfill({
			headers: {
				"Access-Control-Allow-Origin": "*",
				"Access-Control-Expose-Headers": "ETag",
				ETag: '"v1"',
			},
			json: {
				...post,
				description: "",
				bodyMd: "",
				covers: [],
			},
		});
	});
}

async function openList(page: Page, list: object[] = posts) {
	await stubAuth0(page);
	await stubPosts(page, [{ status: 200, json: { posts: list } }]);
	await page.goto("/admin");
	await expect(page.getByRole("link", { name: "Write a post" })).toBeVisible();
}

test("every post is listed with its status in words and when it last changed", async ({
	page,
}) => {
	await openList(page);
	const rows = page.getByRole("list", { name: "Posts" }).getByRole("listitem");
	await expect(rows).toHaveCount(2);

	await expect(rows.nth(0)).toContainText("Winter league fixtures");
	await expect(rows.nth(0)).toContainText("Draft");
	await expect(rows.nth(0)).toContainText("Last edited 29 October");

	await expect(rows.nth(1)).toContainText("Opening day on the green");
	await expect(rows.nth(1)).toContainText("Published");
	await expect(rows.nth(1)).toContainText("Published 5 April 2025");
});

test("each row is one link to edit that post, named by its title", async ({
	page,
}) => {
	await openList(page);
	const rows = page.getByRole("list", { name: "Posts" }).getByRole("listitem");
	await expect(rows.nth(0).getByRole("link")).toHaveCount(1);
	await expect(
		page.getByRole("link", { name: "Winter league fixtures" }),
	).toHaveAttribute("href", "/admin?post=01DRAFT");
	// Deleting happens in the editor, never one slip away on the list.
	await expect(page.getByRole("button", { name: /delete/i })).toHaveCount(0);
});

test("the whole row opens the editor, not just the title", async ({ page }) => {
	await openList(page);
	await stubPost(page);
	const row = page
		.getByRole("list", { name: "Posts" })
		.getByRole("listitem")
		.nth(0);
	const box = await row.boundingBox();
	if (!box) throw new Error("row has no box");
	// Click near the right-hand end, well away from the title text.
	await page.mouse.click(box.x + box.width - 20, box.y + box.height / 2);
	await expect(page).toHaveURL(/\/admin\?post=01DRAFT$/);
	await expect(
		page.getByRole("heading", { level: 1, name: "Edit post" }),
	).toBeVisible();
});

test("Write a post is the page's main action", async ({ page }) => {
	await openList(page);
	await expect(
		page.getByRole("link", { name: "Write a post" }),
	).toHaveAttribute("href", "/admin?post=new");
});

test("events are pointed to the guide for adding them", async ({ page }) => {
	await openList(page);
	await expect(
		page.getByRole("link", { name: "How to add an event" }),
	).toHaveAttribute("href", "/admin?help=events");
});

test("with no posts yet, the page says so and leads to writing one", async ({
	page,
}) => {
	await openList(page, []);
	await expect(page.getByRole("list", { name: "Posts" })).toBeHidden();
	await expect(page.getByText("No news posts yet.")).toBeVisible();
	await expect(page.getByRole("link", { name: "Write a post" })).toBeVisible();
});

test("titles are shown as text, never as HTML", async ({ page }) => {
	await openList(page, [
		{ ...posts[0], title: '<img src=x onerror="window.hacked=1">' },
	]);
	await expect(
		page.getByRole("link", { name: '<img src=x onerror="window.hacked=1">' }),
	).toBeVisible();
	expect(await page.evaluate(() => "hacked" in window)).toBe(false);
});

test("the list works from the keyboard alone", async ({ page }) => {
	await openList(page);
	// Tab through the page, noting what takes focus, until the second row.
	const order: string[] = [];
	for (let i = 0; i < 10 && order.at(-1) !== "Opening day on the green"; i++) {
		await page.keyboard.press("Tab");
		order.push(
			await page.evaluate(
				() => document.activeElement?.textContent?.trim() ?? "",
			),
		);
	}
	const write = order.indexOf("Write a post");
	const first = order.indexOf("Winter league fixtures");
	expect(write).toBeGreaterThanOrEqual(0);
	expect(first).toBeGreaterThan(write);
	expect(order.at(-1)).toBe("Opening day on the green");
	expect(order.length).toBe(first + 2);

	await stubPost(page);
	await page.keyboard.press("Enter");
	await expect(page).toHaveURL(/\/admin\?post=01LIVE$/);
	// Focus moves to the editor's heading, so a screen reader announces it.
	await expect(
		page.getByRole("heading", { level: 1, name: "Edit post" }),
	).toBeFocused();
});

test("a list that won't load says what to do", async ({ page }) => {
	await stubAuth0(page);
	await stubPosts(page, [{ status: 500 }]);
	await page.goto("/admin");
	await expect(page.getByRole("alert")).toContainText(
		"couldn't load the posts",
	);
});

test("while the posts load, placeholder rows hold their place", async ({
	page,
}) => {
	await stubAuth0(page);
	let release = () => {};
	const answered = new Promise<void>((r) => {
		release = r;
	});
	await page.route("https://api.test/api/admin/posts", async (route) => {
		await answered;
		await route.fulfill({ json: { posts } });
	});
	await page.goto("/admin");

	const loading = page.locator("[data-list-loading]");
	await expect(loading).toBeVisible();
	await expect(loading.locator("li")).toHaveCount(3);
	// Placeholders are hidden from screen readers, which hear a status instead.
	await expect(loading.locator("ul")).toHaveAttribute("aria-hidden", "true");
	await expect(page.getByRole("status")).toHaveText("Loading the posts");
	await expect(page.getByText("Loading the posts…")).toHaveCount(0);

	release();
	await expect(
		page.getByRole("list", { name: "Posts" }).getByRole("listitem"),
	).toHaveCount(2);
	await expect(loading).toBeHidden();
});

test("each row shows the post's cover, or the club photo the site uses without one", async ({
	page,
}) => {
	await page.route("https://storage.test/**", (route) =>
		route.fulfill({
			contentType: "image/png",
			// A 1x1 PNG.
			body: Buffer.from(
				"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
				"base64",
			),
		}),
	);
	await openList(page);
	const rows = page.getByRole("list", { name: "Posts" }).getByRole("listitem");
	// Decorative: the title names the post.
	await expect(rows.nth(1).locator("img")).toHaveAttribute("alt", "");
	await expect(rows.nth(1).locator("img")).toHaveAttribute(
		"src",
		"https://storage.test/posts/01COVER.jpg?sig",
	);
	await expect(rows.nth(0).locator("img")).toHaveAttribute(
		"src",
		/two-crown-green-bowls/,
	);
});

test("a cover that can't be shown leaves an empty frame, not a broken image", async ({
	page,
}) => {
	await page.route("https://storage.test/**", (route) =>
		route.fulfill({ status: 403 }),
	);
	// One with the key but no link (the API couldn't sign one), one whose link won't load.
	await openList(page, [
		{ ...posts[1], id: "a", title: "No link", imageUrls: undefined },
		{ ...posts[1], id: "b", title: "Link fails" },
	]);
	const rows = page.getByRole("list", { name: "Posts" }).getByRole("listitem");
	for (const row of [rows.nth(0), rows.nth(1)]) {
		// A browser draws an image with no source as broken, so it's a plain box.
		await expect(row.locator("img")).toHaveCount(0);
		await expect(row.locator("[data-thumbnail]")).toBeVisible();
	}
});
