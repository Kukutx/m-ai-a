// Claude on AWS Bedrock in the classic console's model form (1.0.55). Nothing here calls AWS or Anthropic: AWS's
// refusals are answers of the test route replayed in the browser.
import { allowConsoleError, expect, expectAccessible, openPage, signIn, test } from "./helpers.js";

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

/** The server's 400 for details its rules refuse, which the browser logs: expected where a test provokes one. */
const refusalsExpected = (page) => allowConsoleError(page, /status of 400 \(Bad Request\) \S+\/v1\/admin\/model-connections(?:\/test)?$/);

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
  refusalsExpected(page);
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

test("asks for the key before a test, and gives AWS's advice only when AWS answered", async ({ page }) => {
  const sent = connectionPosts(page);
  const dialog = await bedrockForm(page);
  const key = dialog.getByLabel(/^API key/);
  // No key: the form says so, and nothing is sent.
  await dialog.getByRole("button", { name: "Test the connection" }).click();
  expect(await key.evaluate((el) => el.validity.valueMissing)).toBe(true);
  expect(sent).toEqual([]);
  // A refusal of this server before any call (no status: AWS never answered) is not AWS's refusal.
  await key.fill(KEY);
  await key.press("Tab");
  const result = dialog.locator(".notice.error");
  await answerTest(page, { code: "auth_failed", status: null, durationMs: 0, error: "a Claude model on AWS Bedrock needs a Bedrock API key" });
  await dialog.getByRole("button", { name: "Test the connection" }).click();
  await expect(result).toContainText("The API key is missing");
  await expect(result).not.toContainText("AWS refused");
  await page.unroute("**/v1/admin/model-connections/test");
  await answerTest(page, { code: "model_not_found", status: null, error: "not found" });
  await dialog.getByRole("button", { name: "Test the connection" }).click();
  await expect(result).not.toContainText("AWS did not find");
});

test("says in Italian why a Bedrock region, address or key is refused, at a field on screen", async ({ page }) => {
  refusalsExpected(page);
  const dialog = await bedrockForm(page, { lang: "it" });
  const save = dialog.locator('button[type="submit"]');
  // The message next to a control marked as wrong.
  const said = async (control) => {
    await expect(control).toHaveAttribute("aria-invalid", "true");
    const id = await control.getAttribute("aria-describedby");
    return dialog.locator(`[id="${id.split(" ").at(-1)}"]`);
  };
  // In the EU on a global profile: the region field says why, in Italian, not "this value is not valid".
  await dialog.getByLabel("Modello", { exact: true }).selectOption({ label: "Altro…" });
  await dialog.locator('input[name="model"]').fill("global.anthropic.claude-haiku-5-5");
  await dialog.locator('input[name="apiKey"]').fill(KEY);
  await dialog.locator('select[name="region"]').evaluate((el) => {
    el.value = "eu";
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await save.click();
  const region = await said(dialog.locator('select[name="region"]'));
  await expect(region).toBeVisible();
  await expect(region).toContainText("«Nell'UE» non è vero per questa regione AWS o questo profilo di inferenza");
  await expect(dialog.locator(".notice.error")).not.toContainText("non è valido");

  // An address over http: refused before anything is sent, at the address.
  await dialog.locator('select[name="region"]').evaluate((el) => {
    el.value = "";
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await dialog.locator('input[name="baseUrl"]').fill("http://bedrock-runtime.eu-south-1.amazonaws.com/anthropic");
  // A key goes only to the address it was typed for: typed again for this one.
  await dialog.locator('input[name="apiKey"]').fill(KEY);
  await save.click();
  await expect(await said(dialog.locator('input[name="baseUrl"]'))).toContainText("inizia con https://");

  // Claude's own API (no address on screen) with a Bedrock API key: said at the provider, which offers AWS Bedrock.
  await dialog.locator('select[name="provider"]').selectOption("anthropic");
  await expect(dialog.locator('input[name="baseUrl"]')).toBeHidden();
  await dialog.locator('input[name="apiKey"]').fill("ABSKdGVzdC1vbmx5LW5vdC1hLXJlYWwta2V5LTAwMDAwMDAw");
  await save.click();
  const provider = await said(dialog.locator('select[name="provider"]'));
  await expect(provider).toBeVisible();
  await expect(provider).toContainText("Scegli AWS Bedrock (Claude) come fornitore");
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
