import { expect, openPage, seed, signIn, test } from "./helpers.js";

/** Who may read some knowledge, chosen in words (lib/ui.js accessChooser), and the access tags the console sends. */
const headers = () => ({ authorization: `Bearer ${seed().adminKey}` });
/** The body of the next request the console sends (none sent fails the test within 15 seconds). */
const sent = (page, method, path) =>
  page.waitForRequest((r) => r.method() === method && new URL(r.url()).pathname.startsWith(`/v1/admin${path}`), { timeout: 15_000 }).then((r) => r.postDataJSON());

test("a source's readers: chosen, refused when unclear, saved unchanged, switched and back", async ({ page, request }) => {
  // Five saves in two dialogs: about 15 seconds, more on a busy machine.
  test.slow();
  const stamp = Date.now();
  const name = `Access e2e ${stamp}`;
  const feed = `Access feed e2e ${stamp}`;
  try {
    await signIn(page);
    await openPage(page, "knowledge");
    await page.getByRole("button", { name: "Add knowledge" }).click();
    const add = page.getByRole("dialog", { name: "Add knowledge" });
    await add.getByLabel("Name").fill(name);
    await add.getByLabel("Type").selectOption("manual");
    const who = add.getByRole("group", { name: "Who can read it" });
    await expect(who.getByRole("radio", { name: "Everyone" })).toBeChecked();
    await expect(who.getByRole("textbox")).toBeHidden();

    // No group named, or a name of the other choices: said on the field, nothing sent.
    await who.getByRole("radio", { name: "Only these groups" }).check();
    const groups = who.getByRole("textbox", { name: "Only these groups" });
    await add.getByRole("button", { name: "Add", exact: true }).click();
    await expect(groups).toHaveAttribute("aria-invalid", "true");
    await expect(groups).toHaveAccessibleDescription("Enter at least one group name.");
    await groups.fill("staff, public");
    await add.getByRole("button", { name: "Add", exact: true }).click();
    await expect(groups).toHaveAccessibleDescription('"public" is not a group name: choose one of the options above.');
    await expect(add).toBeVisible();

    await groups.fill("staff, hr");
    const created = sent(page, "POST", "/sources");
    await add.getByRole("button", { name: "Add", exact: true }).click();
    expect((await created).access).toEqual(["staff", "hr"]);
    // The upload of its files opens by itself.
    await expect(page.getByRole("dialog", { name: `Upload to ${name}` })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("dialog[open]")).toHaveCount(0);

    // Opened again: the same choice. Saved unchanged, and after switching away and back, it sends the same tags.
    const edit = async () => {
      await page.locator("tr", { hasText: name }).getByRole("button", { name: "Edit" }).click();
      return page.locator("dialog[open]").getByRole("group", { name: "Who can read it" });
    };
    let chooser = await edit();
    await expect(chooser.getByRole("radio", { name: "Only these groups" })).toBeChecked();
    await expect(chooser.getByRole("textbox")).toHaveValue("staff, hr");
    let saved = sent(page, "PATCH", "/sources/");
    await page.locator("dialog[open]").getByRole("button", { name: "Save" }).click();
    expect((await saved).access).toEqual(["staff", "hr"]);
    await expect(page.locator("dialog[open]")).toHaveCount(0);

    chooser = await edit();
    await chooser.getByRole("radio", { name: "Everyone" }).check();
    await expect(chooser.getByRole("textbox")).toBeHidden();
    await chooser.getByRole("radio", { name: "Only these groups" }).check();
    await expect(chooser.getByRole("textbox")).toHaveValue("staff, hr");
    saved = sent(page, "PATCH", "/sources/");
    await page.locator("dialog[open]").getByRole("button", { name: "Save" }).click();
    expect((await saved).access).toEqual(["staff", "hr"]);
    await expect(page.locator("dialog[open]")).toHaveCount(0);

    chooser = await edit();
    await chooser.getByRole("radio", { name: "Anyone signed in" }).check();
    saved = sent(page, "PATCH", "/sources/");
    await page.locator("dialog[open]").getByRole("button", { name: "Save" }).click();
    expect((await saved).access).toEqual(["users"]);
    await expect(page.locator("dialog[open]")).toHaveCount(0);

    // A feed has no readers to choose: an empty group left behind the hidden chooser does not stop it.
    await page.getByRole("button", { name: "Add knowledge" }).click();
    await add.getByLabel("Name").fill(feed);
    const url = add.getByRole("textbox", { name: "URL", exact: true });
    const urlLabel = add.locator("label").filter({ has: page.getByRole("textbox", { name: "URL", exact: true }) });
    // The start page's hint and its «?» are for crawled sites only, and close when hidden.
    await expect(url).toHaveAccessibleDescription("The site's start page, or a sitemap.");
    await urlLabel.getByRole("button", { name: "Read more" }).click();
    await expect(urlLabel.getByText(/Links are followed on the same site/)).toBeVisible();
    await add.getByLabel("Type").selectOption("api");
    await expect(urlLabel.getByText("The site's start page, or a sitemap.")).toBeHidden();
    await expect(urlLabel.getByRole("button", { name: "Read more" })).toBeHidden();
    await expect(urlLabel.getByText(/Links are followed on the same site/)).toBeHidden();
    await expect(url).toHaveAccessibleDescription("");
    await add.getByLabel("Type").selectOption("website");
    await expect(url).toHaveAccessibleDescription("The site's start page, or a sitemap.");
    await expect(urlLabel.getByRole("button", { name: "Read more" })).toHaveAttribute("aria-expanded", "false");
    await expect(urlLabel.getByText(/Links are followed on the same site/)).toBeHidden();

    await add.getByRole("group", { name: "Who can read it" }).getByRole("radio", { name: "Only these groups" }).check();
    await add.getByLabel("Type").selectOption("suggestions");
    await expect(add.getByRole("group", { name: "Who can read it" })).toBeHidden();
    await url.fill("https://feed.example.invalid/most-searched");
    const feedSent = sent(page, "POST", "/sources");
    await add.getByRole("button", { name: "Add", exact: true }).click();
    expect((await feedSent).access).toEqual(["public"]);
    await expect(page.locator("dialog[open]")).toHaveCount(0);
  } finally {
    const sources = await (await request.get("/v1/admin/sources", { headers: headers() })).json();
    for (const s of sources.filter((x) => x.name === name || x.name === feed)) await request.delete(`/v1/admin/sources/${s.id}`, { headers: headers() });
  }
});

test("a new key reads everyone's knowledge and what its choice adds, and its secret is not closed away unasked", async ({ page, request }) => {
  // Copy works as in a browser that lets the page write to the clipboard.
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const stamp = Date.now();
  const names = [`Signed-in key ${stamp}`, `Admin key ${stamp}`];
  try {
    await signIn(page);
    await openPage(page, "settings");
    await page.getByRole("button", { name: "New key" }).click();
    let dialog = page.getByRole("dialog", { name: "New key" });
    await dialog.getByLabel("Name").fill(names[0]);
    const reads = dialog.getByRole("group", { name: "Knowledge the key may read" });
    await expect(reads.getByRole("radio", { name: "Only the knowledge for everyone" })).toBeChecked();
    await reads.getByRole("radio", { name: "Also the knowledge for anyone signed in" }).check();
    const created = sent(page, "POST", "/keys");
    await dialog.getByRole("button", { name: "Create key" }).click();
    // The server matches a key's tags as given: everyone's knowledge is among them.
    expect((await created).access).toEqual(["public", "users"]);
    await expect(dialog.getByText("API key (shown once)")).toBeVisible();
    // Create is gone with the form: the focus is on the next step.
    await expect(dialog.getByRole("button", { name: "Copy" })).toBeFocused();

    // Escape before copying asks first, naming what is lost; Cancel keeps the key in view.
    await page.keyboard.press("Escape");
    const ask = page.getByRole("dialog", { name: "Close without copying the key?" });
    await expect(ask).toHaveAccessibleDescription("It is not shown again.");
    await ask.getByRole("button", { name: "Cancel" }).click();
    await expect(ask).toHaveCount(0);
    await expect(dialog.getByText("API key (shown once)")).toBeVisible();
    // A copy the browser refused (the person is told to press Ctrl+C) does not count as copied.
    await page.evaluate(() => {
      window.__copy = [navigator.clipboard.writeText, document.execCommand];
      navigator.clipboard.writeText = () => Promise.reject(new Error("refused"));
      document.execCommand = () => false;
    });
    await dialog.getByRole("button", { name: "Copy" }).click();
    await expect(dialog.getByText(/the text is selected, press Ctrl\+C/)).toBeVisible();
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(ask).toBeVisible();
    await ask.getByRole("button", { name: "Cancel" }).click();
    await page.evaluate(() => ([navigator.clipboard.writeText, document.execCommand] = window.__copy));
    // Back asks too, and staying keeps the page and the key.
    await page.goBack();
    await expect(ask).toBeVisible();
    await ask.getByRole("button", { name: "Cancel" }).click();
    await expect(page).toHaveURL(/#\/settings/);
    await expect(dialog.getByText("API key (shown once)")).toBeVisible();
    // Copied: it closes at once.
    await dialog.getByRole("button", { name: "Copy" }).click();
    await expect(dialog.getByRole("button", { name: "Copied" })).toBeVisible();
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    const keys = await (await request.get("/v1/admin/keys", { headers: headers() })).json();
    expect(keys.find((k) => k.name === names[0]).access).toEqual(["public", "users"]);

    // Groups asked for and left empty: said on the field. Another scope hides the choice, and it no longer stops Create.
    await page.getByRole("button", { name: "New key" }).click();
    dialog = page.getByRole("dialog", { name: "New key" });
    await dialog.getByLabel("Name").fill(names[1]);
    await reads.getByRole("radio", { name: "Also the knowledge of these groups" }).check();
    await dialog.getByRole("button", { name: "Create key" }).click();
    await expect(reads.getByRole("textbox", { name: "Also the knowledge of these groups" })).toHaveAccessibleDescription("Enter at least one group name.");
    await dialog.getByLabel("Scope").selectOption("admin");
    await expect(reads).toBeHidden();
    const admin = sent(page, "POST", "/keys");
    await dialog.getByRole("button", { name: "Create key" }).click();
    expect(await admin).toMatchObject({ scopes: ["admin"], access: ["public"] });
    await expect(dialog.getByText("API key (shown once)")).toBeVisible();
    // Done is the person's own choice: no question.
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(page.locator("dialog[open]")).toHaveCount(0);
  } finally {
    const keys = await (await request.get("/v1/admin/keys", { headers: headers() })).json();
    for (const k of keys.filter((x) => names.includes(x.name))) await request.delete(`/v1/admin/keys/${k.id}`, { headers: headers() });
  }
});
