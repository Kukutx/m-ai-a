// Claude on AWS Bedrock and Claude behind a gateway in the classic console's model form (1.0.54). Nothing here calls AWS
// or Anthropic: AWS's refusals are answers of the test route replayed in the browser.
import { expect, expectAccessible, openPage, seed, signIn, test } from "./helpers.js";

const BEDROCK = "https://bedrock-runtime.eu-south-1.amazonaws.com/anthropic";
const PROFILE = "eu.anthropic.claude-haiku-5-5";
const KEY = "test-bedrock-key-0000000000000000";

/** The form's POSTs to the connections API (save, test, model list), to see that none was sent. */
function connectionPosts(page) {
  const sent = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && /\/v1\/admin\/model-connections(?:\/test|\/models)?$/.test(new URL(r.url()).pathname)) sent.push(new URL(r.url()).pathname);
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

test("asks for AWS Bedrock's address before anything is sent, so the key never goes to Anthropic's API", async ({ page }) => {
  const sent = connectionPosts(page);
  const dialog = await bedrockForm(page);
  const address = dialog.getByLabel("Server address (base URL)");
  await expect(address).toHaveValue("");
  await dialog.getByRole("combobox", { name: /^Model/ }).fill(PROFILE);
  await dialog.locator('input[name="apiKey"]').fill(KEY);
  await dialog.getByRole("button", { name: "Test the connection" }).click();
  await dialog.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(dialog).toBeVisible();
  expect(await address.evaluate((el) => el.validity.valueMissing)).toBe(true);
  expect(sent).toEqual([]);
  // With the address it is sent.
  await address.fill(BEDROCK);
  await answerTest(page, { code: "auth_failed", status: 403, error: "AWS refused the call." });
  await dialog.getByRole("button", { name: "Test the connection" }).click();
  await expect(dialog.locator(".notice.error")).toBeVisible();
  expect(sent).toEqual(["/v1/admin/model-connections/test"]);
});

test("says what to fix on AWS when Bedrock refuses the test", async ({ page }) => {
  const dialog = await bedrockForm(page);
  await dialog.getByLabel("Server address (base URL)").fill(BEDROCK);
  await dialog.getByRole("combobox", { name: /^Model/ }).fill(PROFILE);
  await dialog.locator('input[name="apiKey"]').fill(KEY);
  const result = dialog.locator(".notice.error");
  const tried = async (body, says, never) => {
    await page.unroute("**/v1/admin/model-connections/test");
    await answerTest(page, body);
    await dialog.getByRole("button", { name: "Test the connection" }).click();
    await expect(result).toContainText(says);
    await expect(result).not.toContainText(never);
  };
  await tried({ code: "auth_failed", status: 403, error: "AWS refused the call." }, "AWS refused the call", "The API key was refused");
  await tried({ code: "model_not_found", status: 404, error: "AWS does not find this model here." }, "check the inference profile id", "Load the server's models");
  await tried({ code: "model_not_found", status: 400, error: "This model is served only through an inference profile." }, PROFILE, "Load the server's models");
  // An address without /anthropic is found by this server, before any call, as an address to fix.
  await page.unroute("**/v1/admin/model-connections/test");
  await dialog.getByLabel("Server address (base URL)").fill("https://bedrock-runtime.eu-south-1.amazonaws.com");
  await dialog.getByRole("button", { name: "Test the connection" }).click();
  await expect(result).toContainText("ending in /anthropic");
  await expect(result).not.toContainText("API key");
  await expectAccessible(page, { include: "dialog[open]" });
});

test("keeps the address of a gateway in front of Anthropic's API when the connection is edited", async ({ page }) => {
  const auth = { authorization: `Bearer ${seed().adminKey}` };
  const gateway = "https://llm-gateway.example.com/";
  const conn = await (await page.request.post("/v1/admin/model-connections", {
    headers: auth,
    data: { name: "Claude gateway e2e", provider: "anthropic", baseUrl: gateway, model: "claude-haiku-5-5", apiKey: "sk-ant-test-000000000000", aliases: ["gateway"] },
  })).json();
  await signIn(page);
  await openPage(page, "models");
  const row = page.locator("main tr", { hasText: "Claude gateway e2e" });
  await row.getByRole("button", { name: "Edit" }).click();
  const form = page.locator("dialog[open]");
  const address = form.getByLabel("Server address (base URL)");
  await expect(address).toHaveValue(gateway);
  // Its test goes to the same address, with the saved key.
  await answerTest(page, { ok: true, reply: "OK", error: null, code: null, status: null });
  const probe = page.waitForRequest((r) => r.method() === "POST" && r.url().endsWith("/v1/admin/model-connections/test"));
  await form.getByRole("button", { name: "Test the connection" }).click();
  expect((await probe).postDataJSON()).toMatchObject({ provider: "anthropic", baseUrl: gateway, connectionId: conn.id });
  await expect(form.locator(".notice", { hasText: "Works" })).toBeVisible();
  await form.locator('input[name="name"]').fill("Claude gateway e2e 2");
  const saved = page.waitForResponse((r) => r.request().method() === "PATCH" && r.url().includes(`/v1/admin/model-connections/${conn.id}`));
  await form.getByRole("button", { name: "Save", exact: true }).click();
  expect((await saved).status()).toBe(200);
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  const stored = (await (await page.request.get("/v1/admin/model-connections", { headers: auth })).json()).find((c) => c.id === conn.id);
  expect(stored).toMatchObject({ name: "Claude gateway e2e 2", baseUrl: gateway, hasApiKey: true });

  // A new Claude connection offers the address, empty and optional: Anthropic's API without one.
  await page.locator("main").getByRole("button", { name: "Connect a model" }).click();
  const create = page.locator("dialog[open]");
  await expect(create.locator('select[name="provider"]')).toHaveValue("anthropic");
  const empty = create.getByLabel("Server address (base URL)");
  await expect(empty).toBeVisible();
  await expect(empty).toHaveValue("");
  expect(await empty.evaluate((el) => el.required)).toBe(false);
  await create.getByRole("button", { name: "Cancel" }).click();
  await page.request.delete(`/v1/admin/model-connections/${conn.id}`, { headers: auth });
});

// Pictures for the review, in Italian with the light theme: a laptop (1366 × 768) and a phone of 390 px with its text at
// 125 % (312 CSS px). Saved in the test's output folder.
for (const [device, viewport] of [["laptop", { width: 1366, height: 768 }], ["phone", { width: 312, height: 675 }]]) {
  test(`shows AWS's refusals in Italian (${device})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.emulateMedia({ colorScheme: "light" });
    const dialog = await bedrockForm(page, { lang: "it", phone: device === "phone" });
    await dialog.locator('input[name="baseUrl"]').fill(BEDROCK);
    await dialog.locator('input[name="model"]').fill(PROFILE);
    await dialog.locator('input[name="apiKey"]').fill(KEY);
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
    await page.unroute("**/v1/admin/model-connections/test");
    await dialog.locator('input[name="baseUrl"]').fill("https://bedrock-runtime.eu-south-1.amazonaws.com");
    await dialog.locator("button", { hasText: "Prova la connessione" }).click();
    await expect(result).toContainText("/anthropic");
    await result.scrollIntoViewIfNeeded();
    await page.screenshot({ path: test.info().outputPath(`bedrock-address-${device}.png`) });
    // The empty address, refused by the form itself.
    await dialog.locator('input[name="baseUrl"]').fill("");
    await dialog.locator('button[type="submit"]').click();
    expect(await dialog.locator('input[name="baseUrl"]').evaluate((el) => el.validity.valueMissing)).toBe(true);
    await dialog.locator('input[name="baseUrl"]').scrollIntoViewIfNeeded();
    await page.screenshot({ path: test.info().outputPath(`bedrock-no-address-${device}.png`) });
  });
}
