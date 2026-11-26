import { test, expect } from "@playwright/test";

const storageKey = "impact-scoring.formulas.v1";

async function openEditor(page, pillar) {
  const toggle = page.locator(`#toggle-${pillar}`);
  if (await toggle.getAttribute("aria-expanded") === "false") await toggle.click();
  const editor = page.locator(`[data-editor="${pillar}"]`);
  await editor.locator("summary").click();
  return page.locator(`form[data-formula="${pillar}"]`);
}

test.beforeEach(async ({ page }) => {
  // External branding is unrelated to scoring; keep tests deterministic and offline.
  await page.route(/https:\/\/(cdn\.design-system\.canada\.ca|avatars\.githubusercontent\.com)\//, route => route.fulfill({ body: "" }));
  await page.goto("/");
});

test("default product scores, expansions and dictionary interactions are preserved", async ({ page }) => {
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const expected = { all: [80, 86, 90], notify: [91, 94, 94], forms: [77, 87, 84], design: [72, 78, 91] };
  for (const [product, scores] of Object.entries(expected)) {
    await page.locator("#product").selectOption(product);
    for (const [index, id] of ["access", "delivery", "reliability"].entries()) {
      await expect(page.locator(`#toggle-${id} .score-number`)).toHaveText(`${scores[index]} / 100`);
    }
  }
  await page.locator("#toggle-access").click();
  await expect(page.locator("#panel-access")).not.toHaveAttribute("inert");
  await page.locator("#product").selectOption("notify");
  await expect(page.locator("#toggle-access")).toHaveAttribute("aria-expanded", "true");
  await page.locator("#panel-access [data-term='adoption']").first().click();
  await expect(page.locator("#term-adoption")).toBeFocused();
  await expect(page).toHaveURL(/#term-adoption$/);
  await page.locator("#dictionary-search").fill("CFR");
  await expect(page.locator("#term-cfr")).toBeVisible();
  await page.locator("#clear-search").click();
  await expect(page.locator("#dictionary-search")).toBeFocused();
  await expect(page.locator("#term-count")).toHaveText("42 terms");
  await page.locator("#alphabet [data-letter='S']").click();
  await expect(page.locator("#alphabet [data-letter='S']")).toHaveAttribute("aria-pressed", "true");
  await page.locator("#toggle-access").click();
  await expect(page.locator("#panel-access")).toHaveAttribute("inert");
  expect(errors).toEqual([]);
});

test("removing a parent keeps its cards, updates scores and dictionary, persists and resets", async ({ page }) => {
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.locator("#product").selectOption("notify");
  const form = await openEditor(page, "access");
  await form.locator("[data-include='adoption']").uncheck();
  await form.locator("[data-weight='reach']").fill("60");
  await form.getByRole("button", { name: "Apply formula" }).click();
  await expect(page.locator("#toggle-access .score-number")).toHaveText("96 / 100");
  await expect(page.locator("[data-parent='adoption'] .family-heading")).toContainText("Context metric");
  await expect(page.locator("[data-metric='notify-current']")).toBeVisible();
  await expect(page.locator("[data-formula-metric='adoption']")).toHaveCount(0);
  await expect(page.locator("#term-access-score")).toContainText("Reach 60%");
  await expect(form.getByRole("button", { name: "Apply formula" })).toBeFocused();
  await page.reload();
  await expect(page.locator("#toggle-access .score-number")).toHaveText("82 / 100");
  const reloaded = await openEditor(page, "access");
  await expect(reloaded.locator("[data-include='adoption']")).not.toBeChecked();
  await reloaded.getByRole("button", { name: "Reset to default" }).click();
  await expect(page.locator("#toggle-access .score-number")).toHaveText("80 / 100");
  await page.reload();
  await expect(page.locator("#toggle-access .score-number")).toHaveText("80 / 100");
  expect(errors).toEqual([]);
});

test("invalid and empty drafts never change active or saved formulas; drafts survive product switching", async ({ page }) => {
  const form = await openEditor(page, "access");
  await form.locator("[data-weight='reach']").fill("40");
  await form.getByRole("button", { name: "Apply formula" }).click();
  await expect(page.locator("#error-access")).toContainText("current total is 110%");
  await expect(page.locator("#toggle-access .score-number")).toHaveText("80 / 100");
  expect(await page.evaluate(key => localStorage.getItem(key), storageKey)).toBeNull();
  await page.locator("#product").selectOption("forms");
  await expect(form.locator("[data-weight='reach']")).toHaveValue("40");
  await expect(page.locator("[data-editor='access']")).toHaveAttribute("open");
  await form.locator("[data-weight='reach']").fill("");
  await form.getByRole("button", { name: "Apply formula" }).click();
  await expect(page.locator("#error-access")).toContainText("Weight for Reach");
  for (const id of ["reach", "adoption", "scale", "market"]) await form.locator(`[data-include="${id}"]`).uncheck();
  await form.getByRole("button", { name: "Apply formula" }).click();
  await expect(page.locator("#error-access")).toContainText("at least one metric");
  await expect(page.locator("#toggle-access .score-number")).toHaveText("77 / 100");
});

test("context inputs and fractional percentages are displayed and scored accurately", async ({ page }) => {
  const form = await openEditor(page, "reliability");
  await form.locator("[data-include='mttr']").uncheck();
  await form.locator("[data-include='mttd']").check();
  await form.locator("[data-weight='availability']").fill("50.25");
  await form.locator("[data-weight='mttd']").fill("29.75");
  await form.getByRole("button", { name: "Apply formula" }).click();
  await expect(page.locator("#panel-reliability .formula-note").first()).toContainText("50.25%");
  await expect(page.locator("[data-formula-metric='availability']")).toContainText("0.5025");
  await expect(page.locator("#term-reliability-score")).toContainText("Mean Time to Detect (MTTD) 29.75%");
  await expect(page.locator("[data-metric='mttr']")).toContainText("Context metric");
  await page.locator("#product").selectOption("forms");
  await expect(page.locator("#toggle-reliability .score-number")).toHaveText("93 / 100");
});

test("corrupted saved formulas are reported and can be replaced by a reset", async ({ page }) => {
  await page.evaluate(key => localStorage.setItem(key, "{broken"), storageKey);
  await page.reload();
  await expect(page.locator("#app-error")).toContainText("Saved formulas could not be loaded");
  await expect(page.locator("#toggle-access .score-number")).toHaveText("80 / 100");
  const form = await openEditor(page, "access");
  await form.getByRole("button", { name: "Reset to default" }).click();
  await expect(page.locator("#app-error")).toBeHidden();
  await page.reload();
  await expect(page.locator("#app-error")).toBeHidden();
});

test("storage failures do not activate an unsaved formula", async ({ page }) => {
  await page.evaluate(() => {
    Storage.prototype.setItem = () => { throw new DOMException("Storage full", "QuotaExceededError"); };
  });
  const form = await openEditor(page, "access");
  await form.locator("[data-weight='reach']").fill("40");
  await form.locator("[data-weight='adoption']").fill("20");
  await form.getByRole("button", { name: "Apply formula" }).click();
  await expect(page.locator("#error-access")).toContainText("Formula not applied. Storage full");
  await expect(page.locator("#toggle-access .score-number")).toHaveText("80 / 100");
  await expect(page.locator("[data-formula-metric='reach']")).toContainText("0.3");
});

test("formula editing works by keyboard on a narrow viewport without horizontal overflow", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  const form = await openEditor(page, "access");
  await form.locator("[data-weight='reach']").fill("40");
  await form.locator("[data-weight='adoption']").fill("20");
  await form.locator("[data-weight='adoption']").press("Enter");
  await expect(page.locator("#toggle-access .score-number")).toHaveText("81 / 100");
  await expect(form.getByRole("button", { name: "Apply formula" })).toBeFocused();
  const dimensions = await page.evaluate(() => ({
    width: document.documentElement.scrollWidth,
    viewport: window.innerWidth
  }));
  expect(dimensions.width).toBeLessThanOrEqual(dimensions.viewport);
});
