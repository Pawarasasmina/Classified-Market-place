const test = require("node:test");
const assert = require("node:assert/strict");
const { chromium } = require("playwright-core");
const { randomUUID } = require("node:crypto");
const req = require("node:module").createRequire(
  require("node:path").resolve(__dirname, "../../apps/api/package.json"),
);
const { PrismaClient } = req("@prisma/client");
const jwt = req("jsonwebtoken");
const base = "http://127.0.0.1:3818",
  api = "http://127.0.0.1:3817";

test("free listing, moderation, buyer comparison and reporting metrics", async () => {
  assert.match(
    process.env.DATABASE_URL ?? "",
    /^postgresql:\/\/postgres(?::postgres)?@127\.0\.0\.1:55917\/postgres\?schema=review$/,
  );
  assert.equal(
    process.env.JWT_SECRET,
    "isolated-development-17-local-session-only",
  );
  const db = new PrismaClient();
  const browser = await chromium.launch({
    channel: "chrome",
    args: [
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
    ],
  });
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  await context.tracing.start({ screenshots: true, snapshots: true });
  const p = await context.newPage();
  p.setDefaultTimeout(13000);
  const errors = [];
  p.on("pageerror", (e) => errors.push(p.url() + " " + e.message));
  await p.route("**/*", (r) =>
    [api, base].includes(new URL(r.request().url()).origin)
      ? r.continue()
      : r.abort(),
  );
  const key = randomUUID().slice(0, 8),
    title = "Studio camera " + key;
  async function account(role) {
    const user = await db.user.create({
      data: {
        email: randomUUID() + "@example.test",
        role,
        phoneVerified: true,
        emailVerified: true,
        displayName: "Test " + key,
        sellerProfile: { create: { status: "APPROVED" } },
      },
    });
    const session = await db.refreshToken.create({
      data: {
        tokenHash: randomUUID(),
        userId: user.id,
        expiresAt: new Date(Date.now() + 3600000),
      },
    });
    return {
      id: user.id,
      value: jwt.sign(
        { sub: user.id, sid: session.id },
        process.env.JWT_SECRET,
        { expiresIn: "1h" },
      ),
    };
  }
  async function go(user, path) {
    await context.addCookies([
      { url: base, name: "marketplace_access_token", value: user.value },
    ]);
    const response = await p.goto(base + path, {
      waitUntil: "load",
      timeout: 45000,
    });
    assert.ok(response.ok(), path);
  }
  const click = (name) =>
    p.getByRole("button", { name, exact: true }).first().click();
  const get = (user, path) =>
    fetch(api + "/listing-insights/" + path, {
      headers: { Authorization: "Bearer " + user.value },
    });
  try {
    const seller = await account("USER"),
      buyer = await account("USER"),
      admin = await account("ADMIN");
    const category = await db.category.upsert({
      where: { slug: "review-camera" },
      update: {},
      create: { name: "Cameras", slug: "review-camera" },
    });
    await go(seller, "/sell");
    await p
      .getByText(/Listing quality/)
      .first()
      .waitFor();
    await click("Next step");
    await p.getByLabel("Listing title").fill(title);
    await p
      .getByLabel("Description")
      .fill(
        "Mirrorless camera, recently serviced, with a compact prime lens and a padded shoulder bag.",
      );
    await click("Next step");
    await click("Take photo");
    await click("Capture");
    await click("Use photo");
    await p.getByText("9 photo slots left").waitFor();
    await click("Next step");
    await p.locator("input[type=number]:visible").first().fill("920");
    await p.getByText("Select location", { exact: true }).click();
    await p.getByPlaceholder("Search by address or area").fill("Dubai Marina");
    await click("Use this location");
    await click("Next step");
    await click("Publish listing");
    await p.waitForURL("**/my-listings?listing=submitted");
    const ad = await db.listing.findFirstOrThrow({
      where: { sellerId: seller.id, title, status: "PENDING" },
    });
    assert.equal(ad.listingPaymentMode, "FREE");
    assert.equal((await get(buyer, "prices/" + ad.id)).status, 404);
    await p.setViewportSize({ width: 1366, height: 900 });
    await go(admin, "/admin/listings/review?listingId=" + ad.id + "&q=" + key);
    const review = p
      .locator("article")
      .filter({ has: p.getByRole("heading", { name: title, exact: true }) });
    const approve = review.locator("button[value=ACTIVE]");
    await approve.waitFor();
    assert.equal(await approve.count(), 1);
    await review
      .locator("textarea[name=reason]")
      .fill("Checked the photo and listing details");
    await approve.click();
    for (let attempt = 0; attempt < 100; attempt++) {
      if (
        (await db.listing.findUniqueOrThrow({ where: { id: ad.id } }))
          .status === "ACTIVE"
      )
        break;
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    assert.equal(
      (await db.listing.findUniqueOrThrow({ where: { id: ad.id } })).status,
      "ACTIVE",
    );
    await go(admin, "/admin/listings/review/analytics");
    await p.getByText("Signal outcomes").waitFor();
    assert.equal((await get(buyer, "moderation-stats")).status, 403);
    assert.equal(
      (await get(buyer, "seller-stats?listing=" + ad.id)).status,
      404,
    );
    for (const data of [
      { price: 900 },
      { price: 900 },
      { status: "PENDING", price: 510 },
      { status: "ACTIVE", price: 850 },
    ])
      await db.listing.update({ where: { id: ad.id }, data });
    assert.deepEqual(
      (await (await get(buyer, "prices/" + ad.id)).json()).points.map(
        (p) => p.amount,
      ),
      [920, 900, 850],
    );
    const other = await db.listing.create({
      data: {
        title: "Travel camera " + key,
        description: "Compact camera",
        price: 700,
        location: "Dubai",
        status: "ACTIVE",
        publishedAt: new Date(),
        sellerId: seller.id,
        categoryId: category.id,
      },
    });
    await go(buyer, "/search?q=" + key);
    await p.getByText(title, { exact: true }).first().waitFor();
    for (const id of [other.id, ad.id]) {
      await go(buyer, "/listings/" + id);
      await p.getByText("Price history", { exact: true }).first().waitFor();
      await p
        .getByRole("button", { name: /Compare/ })
        .first()
        .click();
      await p.getByRole("button", { name: /Added/ }).first().waitFor();
    }
    await click("Save listing");
    await p.getByRole("button", { name: "Remove from saved" }).waitFor();
    await p.getByRole("link", { name: "Chat with seller" }).first().click();
    const message = "Is this camera still available? " + key;
    await p
      .getByRole("textbox", { name: "Message", exact: true })
      .fill(message);
    await click("Send");
    await p.getByText(message, { exact: true }).first().waitFor();
    await p.locator('a[href^="/compare?ids="]').first().click();
    await p.getByRole("heading", { name: "Compare listings" }).waitFor();
    assert.equal(await p.locator('thead a[href^="/listings/"]').count(), 2);
    const differences = p.getByRole("checkbox", { name: "Differences only" });
    await differences.focus();
    await p.keyboard.press("Space");
    assert.ok(await differences.isChecked());
    await p.setViewportSize({ width: 390, height: 844 });
    const language = p.locator("select[aria-label^=Language]").first();
    for (const lang of ["ar", "ur", "hi", "en"]) {
      await language.selectOption(lang);
      await p.waitForFunction((l) => document.documentElement.lang === l, lang);
      await p.reload();
      assert.equal(await p.locator("html").getAttribute("lang"), lang);
      await p
        .getByRole("heading", {
          name: {
            ar: "مقارنة الإعلانات",
            ur: "اشتہارات کا موازنہ",
            hi: "विज्ञापनों की तुलना",
            en: "Compare listings",
          }[lang],
        })
        .waitFor();
      assert.equal(
        await p.locator("html").getAttribute("dir"),
        ["ar", "ur"].includes(lang) ? "rtl" : "ltr",
      );
      assert.ok(
        await p.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
        "overflow " + lang,
      );
    }
    await p.getByRole("link", { name: "Remove", exact: true }).first().click();
    await p.getByText("1/4", { exact: true }).waitFor();
    await p.getByRole("link", { name: "Clear all", exact: true }).click();
    await p.waitForURL(base + "/compare");
    await go(seller, "/messages");
    await p.getByText(message, { exact: true }).first().waitFor();
    await go(seller, "/my-listings/analytics?days=7&listing=" + ad.id);
    await p.getByRole("heading", { name: "Listing performance" }).waitFor();
    const stats = await (
      await get(seller, "seller-stats?days=7&listing=" + ad.id)
    ).json();
    assert.equal(stats.rows.length, 7);
    assert.equal(stats.current.saves, 1);
    assert.equal(stats.current.inquiries, 1);
    assert.deepEqual(errors, []);
  } catch (e) {
    console.error(p.url(), (await p.locator("body").innerText()).slice(0, 900));
    await context.tracing.stop({ path: "failure.zip" });
    throw e;
  } finally {
    await browser.close();
    await db.$disconnect();
  }
});
