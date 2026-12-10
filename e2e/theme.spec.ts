import { test, expect } from "@playwright/test";

/**
 * Color themes are CSS files in public/themes. Picking one on My account loads the
 * file and sets data-theme; the choice survives a reload (pre-paint script in
 * layout.tsx) and the default clears it.
 */
test("a color theme from public/themes applies, survives a reload, and the default clears it", async ({ page }) => {
  await page.goto("/account");
  const picker = page.getByTestId("theme-picker");
  await expect(picker.locator("option")).toHaveCount(5);
  const attr = () => page.evaluate(() => document.documentElement.getAttribute("data-theme"));
  const bg = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--bg").trim());

  expect(await attr()).toBeNull();
  const defaultBg = await bg();

  await picker.selectOption("carbon-coral");
  expect(await attr()).toBe("carbon-coral");
  await expect.poll(bg).not.toBe(defaultBg);

  await page.reload();
  expect(await attr()).toBe("carbon-coral");
  await expect.poll(bg).not.toBe(defaultBg);
  await expect(page.getByTestId("theme-picker")).toHaveValue("carbon-coral");

  await page.getByTestId("theme-picker").selectOption("default");
  expect(await attr()).toBeNull();
  await expect.poll(bg).toBe(defaultBg);
});
