// Claude on AWS Bedrock in the classic console's model form (1.0.55). Nothing here calls AWS or Anthropic: AWS's
// refusals are answers of the test route replayed in the browser.
import { expect, expectAccessible, openPage, signIn, test } from "./helpers.js";

const BEDROCK = "https://bedrock-runtime.eu-south-1.amazonaws.com/anthropic";
const PROFILE = "eu.anthropic.claude-haiku-5-5";
const KEY = "test-bedrock-key-0000000000000000";

/** The form's POSTs to the connections API (save, test, model list), to see what was sent. */
function connectionPosts(page) {
  const sent = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && /\/v1\/admin\/model-connections(?:\/test|\/models)?$/.test(new URL(r.url()).pathname)) sent.push({ path: new URL(r.url()).pathname, body: r.postDataJSON() });
  });
  return sent;
}

/** A connection test that answers as AWS's refusal would come back. */
const answerTest = (page, body) =>
  page.route("**/v1/admin/model-connections/test", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: false, reply: "", durationMs: 120, ...body }) }));

async function bedrockForm(page, { lang, phone } = {}) {
  await signIn(page, lang ? { lang } : {});
  // The menu is a drawer on a phone.
  if (phone) await page.locator(".mobilebar button[aria-label]").first().click();
  await openPage(page, "models");
  await page.locator("main").getByRole("button").filter({ hasText: lang === "it" ? "Collega un modello" : "Connect a model" }).click();
  const dialog = page.locator("dialog[open]");
  await dialog.locator('select[name="provider"]').selectOption("bedrock");
  return dialog;
}

test("the AWS Bedrock kind calls Bedrock's address with an EU profile, and never Anthropic's own API", async ({ page }) => {
  const sent = connectionPosts(page);
  const dialog = await bedrockForm(page);
  const address = dialog.getByLabel("Server address");
  const model = dialog.getByLabel("Model", { exact: true });
  // Its address is shown, filled in with an EU Region, and required; the models are EU inference profiles.
  await expect(address).toBeVisible();
  await expect(address).toHaveValue(BEDROCK);
  expect(await address.evaluate((el) => el.required)).toBe(true);
  await expect(model).toHaveValue("eu.anthropic.claude-opus-5-5");
  await expect(model.locator("option")).toHaveText(["Claude Opus 5.5 on AWS Bedrock (recommended)", "Claude Sonnet 5.5 on AWS Bedrock", "Claude Haiku 5.5 on AWS Bedrock", "Other…"]);
  await expect(dialog).toContainText("Bedrock lists no models here");
  // The default for this address and profile: in the EU, so no note about data outside it.
  await expect(dialog.locator(".fm-note", { hasText: "Processes the data outside the EU" })).toBeHidden();

  // Without the address nothing is sent, the test included.
  await address.fill("");
  await address.press("Tab");
  await dialog.getByRole("button", { name: "Test the connection" }).click();
  expect(await address.evaluate((el) => el.validity.valueMissing)).toBe(true);
  expect(sent).toEqual([]);

  // With it, the test goes there with the key; Bedrock's list of models is never asked for.
  await address.fill(BEDROCK);
  await address.press("Tab");
  await dialog.getByLabel(/^API key/).fill(KEY);
  await dialog.getByLabel(/^API key/).press("Tab");
  await answerTest(page, { code: "auth_failed", status: 403, error: "AWS refused the call." });
  await dialog.getByRole("button", { name: "Test the connection" }).click();
  await expect(dialog.locator(".notice.error")).toContainText("AWS refused the call");
  await page.waitForTimeout(600);
  expect(sent.map((s) => s.path)).toEqual(["/v1/admin/model-connections/test"]);
  expect(sent[0].body).toMatchObject({ provider: "anthropic", baseUrl: BEDROCK, model: "eu.anthropic.claude-opus-5-5", apiKey: KEY });

  // Back to Anthropic's own API: the address goes, and so does the key typed for Bedrock.
  await dialog.getByLabel("Provider").selectOption("anthropic");
  await expect(address).toBeHidden();
  await expect(dialog.getByLabel(/^API key/)).toHaveValue("");
});

test("says what to fix on AWS when Bedrock refuses the test", async ({ page }) => {
  const dialog = await bedrockForm(page);
  await dialog.getByLabel("Model", { exact: true }).selectOption(PROFILE);
  await dialog.getByLabel(/^API key/).fill(KEY);
  await dialog.getByLabel(/^API key/).press("Tab");
  const result = dialog.locator(".notice.error");
  const tried = async (body, says, never) => {
    await page.unroute("**/v1/admin/model-connections/test");
    await answerTest(page, body);
    await dialog.getByRole("button", { name: "Test the connection" }).click();
    await expect(result).toContainText(says);
    await expect(result).not.toContainText(never);
  };
  await tried({ code: "auth_failed", status: 403, error: "AWS refused the call." }, "AWS refused the call", "The API key was refused");
  await tried({ code: "model_not_found", status: 404, error: "AWS does not find this model here." }, "check the inference profile id", "pick it from the Model list");
  await tried({ code: "model_not_found", status: 400, error: "This model is served only through an inference profile." }, PROFILE, "pick it from the Model list");
  // An address without /anthropic is found by this server, before any call, as an address to fix.
  await page.unroute("**/v1/admin/model-connections/test");
  const address = dialog.getByLabel("Server address");
  await address.fill("https://bedrock-runtime.eu-south-1.amazonaws.com");
  await address.press("Tab");
  await dialog.getByLabel(/^API key/).fill(KEY);
  await dialog.getByLabel(/^API key/).press("Tab");
  await dialog.getByRole("button", { name: "Test the connection" }).click();
  await expect(result).toContainText("ending in /anthropic");
  await expect(result).not.toContainText("API key");
  await expectAccessible(page, { include: "dialog[open]" });
});

// Pictures for the review, in Italian with the light theme: a laptop (1366 × 768), a desktop (1440 × 900), a wide screen
// (1920 × 1080) and a phone of 390 px with its text at 125 % (312 CSS px). Saved in the test's output folder.
for (const [device, viewport] of [
  ["laptop", { width: 1366, height: 768 }],
  ["desktop", { width: 1440, height: 900 }],
  ["wide", { width: 1920, height: 1080 }],
  ["phone", { width: 312, height: 675 }],
]) {
  test(`shows the AWS Bedrock kind and AWS's refusals in Italian (${device})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.emulateMedia({ colorScheme: "light" });
    const dialog = await bedrockForm(page, { lang: "it", phone: device === "phone" });
    // Where the new address processes the data is asked of the server a moment after the choice: the note about data
    // outside the EU, shown for Anthropic's own API before, goes once it answers.
    await expect(dialog.locator(".fm-note", { hasText: "fuori dall'UE" })).toBeHidden();
    await page.screenshot({ path: test.info().outputPath(`bedrock-form-${device}.png`) });
    await dialog.locator('input[name="apiKey"]').fill(KEY);
    await dialog.locator('input[name="apiKey"]').press("Tab");
    const result = dialog.locator(".notice.error");
    for (const [name, body] of [
      ["403", { code: "auth_failed", status: 403, error: "AWS refused the call." }],
      ["404", { code: "model_not_found", status: 404, error: "AWS does not find this model here." }],
    ]) {
      await page.unroute("**/v1/admin/model-connections/test");
      await answerTest(page, body);
      await dialog.locator("button", { hasText: "Prova la connessione" }).click();
      await expect(result).toContainText("AWS");
      await result.scrollIntoViewIfNeeded();
      await page.screenshot({ path: test.info().outputPath(`bedrock-${name}-${device}.png`) });
    }
    // The empty address, refused by the form itself.
    await page.unroute("**/v1/admin/model-connections/test");
    await dialog.locator('input[name="baseUrl"]').fill("");
    await dialog.locator("button", { hasText: "Prova la connessione" }).click();
    expect(await dialog.locator('input[name="baseUrl"]').evaluate((el) => el.validity.valueMissing)).toBe(true);
    await dialog.locator('input[name="baseUrl"]').scrollIntoViewIfNeeded();
    await page.screenshot({ path: test.info().outputPath(`bedrock-no-address-${device}.png`) });
  });
}
