import { expect, test } from "@playwright/test";

// AI is "Coming soon" in the first release: Settings → AI shows a placeholder.
// These cover the setup panel (AiSettingsPanel) and come back when AI ships.
test.skip(true, "AI investigations are coming soon");

test("AI setup lives on one page: notice, read-only app, models, on/off", async ({ page }) => {
  await page.goto("/settings/ai");
  await expect(page.getByTestId("ai-enabled-badge")).toHaveText("Off");
  const notice = page.getByTestId("ai-notice");
  if (await notice.isVisible()) {
    await page.getByTestId("ai-accept").check();
    await page.getByTestId("ai-accept-submit").click();
    await expect(notice).toHaveCount(0);
  }
  await page.reload();
  await expect(page.getByTestId("ai-disclaimer-link")).toHaveText("Data handling");
  await expect(notice).toHaveCount(0);
  await expect(page.getByTestId("ai-enable")).toHaveCount(0);
  await expect(page.getByTestId("ai-agents-app").getByTestId("setup-deploy")).toHaveText("Connect the read-only app");
  await expect(page.getByRole("link", { name: "Read-only app settings" })).toHaveAttribute("href", "/settings/integrations/ai-agents");
  await expect(page.getByTestId("ai-add-connection")).toBeVisible();
  await expect(page.getByLabel("Provider", { exact: true })).toHaveCount(0);

  await page.getByTestId("ai-add-connection").click();
  await expect(page.getByLabel("Where does the model run?")).toHaveCount(0);
  const provider = page.getByLabel("Provider", { exact: true });
  await expect(provider.locator("optgroup")).toHaveCount(2);
  await expect(provider.locator("option").nth(1)).toHaveText("OpenAI");
  await expect(provider.locator('optgroup[label="Providers"] option[value="opencode-zen"]')).toHaveCount(1);
  await provider.selectOption("ollama");
  await expect(page.getByLabel("Server URL")).toHaveValue("http://localhost:11434/v1");
  await expect(page.getByText("The setup test sends synthetic input only.", { exact: false })).toBeVisible();
  await expect(page.getByTestId("ai-save")).toBeDisabled();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByTestId("ai-provider-form")).toHaveCount(0);
});

test("models load on their own once a key is entered; no Load models button", async ({ page }) => {
  await page.route("**/api/ai/models", (route) =>
    route.fulfill({ json: { success: true, data: [{ id: "model-a", label: "Model A" }, { id: "model-b", label: "Model B" }] } }));
  await page.goto("/settings/ai");
  await page.getByTestId("ai-add-connection").click();
  await page.getByLabel("Provider", { exact: true }).selectOption("nvidia");
  await expect(page.getByRole("button", { name: "Load models" })).toHaveCount(0);
  await page.getByTestId("ai-key").fill("nvapi-test");
  const model = page.getByTestId("ai-model");
  await expect(model.locator("option")).toHaveCount(3);
  await model.selectOption("model-b");
  await expect(model).toHaveValue("model-b");
  await page.getByRole("button", { name: "Enter a model ID instead" }).click();
  await expect(page.getByTestId("ai-model")).toHaveValue("model-b");
  await page.getByRole("button", { name: "Cancel" }).click();
});
