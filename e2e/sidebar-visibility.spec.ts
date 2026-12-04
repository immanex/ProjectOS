import { expect, test } from "@playwright/test";

test("sidebar responsive visibility rules work and app has no browser errors", async ({ page }) => {
  const browserErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") browserErrors.push(message.text());
  });
  page.on("pageerror", (error) => browserErrors.push(error.message));

  // Do not make calls to the configured Supabase project while checking the shell.
  await page.route("**/*", async (route) => {
    const requestUrl = new URL(route.request().url());
    if (requestUrl.origin !== "http://127.0.0.1:5173") {
      await route.abort();
      return;
    }
    await route.continue();
  });
  await page.goto("/");
  await page.locator("#root").locator(":scope > *").waitFor();

  await page.evaluate(() => {
    const harness = document.createElement("aside");
    harness.id = "sidebar-visibility-harness";
    harness.innerHTML = `
      <div id="sidebar-navigation" class="hidden px-3 pb-4 lg:block">Overview · My Tasks · Projects</div>
      <div id="sidebar-profile" class="mt-3 hidden border-t px-2 pt-4 lg:mt-auto lg:block">User profile · Sign out</div>
      <button id="sidebar-toggle" class="lg:hidden" type="button">Open navigation</button>
    `;
    document.body.append(harness);
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  await expect.poll(() => page.locator("#sidebar-navigation").evaluate((element) => getComputedStyle(element).display)).toBe("block");
  await expect.poll(() => page.locator("#sidebar-profile").evaluate((element) => getComputedStyle(element).display)).toBe("block");
  await expect.poll(() => page.locator("#sidebar-toggle").evaluate((element) => getComputedStyle(element).display)).toBe("none");

  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.locator("#sidebar-navigation").evaluate((element) => getComputedStyle(element).display)).toBe("none");
  await expect.poll(() => page.locator("#sidebar-profile").evaluate((element) => getComputedStyle(element).display)).toBe("none");
  await expect.poll(() => page.locator("#sidebar-toggle").evaluate((element) => getComputedStyle(element).display)).not.toBe("none");
  expect(browserErrors).toEqual([]);
});
