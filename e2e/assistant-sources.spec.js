// The assistant form's national laws and official websites (1.0.55), in its Knowledge category: switched on, the
// starter lists added in one click, an article pasted as its link on Normattiva, the limits changed. What the console
// sends on Save is what the API keeps, and the form shows it again when it is opened after a reload. The two groups
// hold to the console's form pattern on a laptop and on a phone.
import { expect, openCategory, openPage, seed, signIn, test } from "./helpers.js";
import { audit } from "./form-audit.js";

const api = async (request, method, path, data) => {
  const res = await request.fetch(`/v1/admin${path}`, { method, headers: { authorization: `Bearer ${seed().adminKey}` }, data });
  expect(res.ok(), `${method} ${path}: ${res.status()} ${await res.text()}`).toBe(true);
  return res.status() === 204 ? null : res.json();
};

const PASTED = "https://www.normattiva.it/uri-res/N2Ls?urn:nir:stato:legge:1990-08-07;241~art7!vig=2026-12-21";
const ARTICLE = { topic: "Partecipazione al procedimento", ref: "urn:nir:stato:legge:1990-08-07;241~art7" };

test("national laws and official websites: what is set reaches the API and shows again after a reload", async ({ page, request }) => {
  const assistant = await api(request, "POST", "/assistants", { name: "Outside sources e2e", followUps: false, queryRewrite: false });
  const open = async () => {
    await openPage(page, "assistants");
    await page.locator("tr", { hasText: "Outside sources e2e" }).first().getByRole("button", { name: "Edit" }).click();
    const form = page.getByRole("dialog", { name: "Edit Outside sources e2e" });
    await openCategory(page, "Knowledge");
    return { form, laws: form.getByRole("group", { name: "National laws" }), sites: form.getByRole("group", { name: "Official websites" }) };
  };
  const lawStarter = "Add the starter list for a Comune (16 articles)";
  const siteStarter = "Add the starter list for public administration in Italy (17 sites)";
  try {
    await page.setViewportSize({ width: 1366, height: 768 });
    await signIn(page);
    let { form, laws, sites } = await open();
    // Off, as a new assistant starts: only the switch shows.
    await expect(laws.getByRole("checkbox", { name: "Read the laws on Normattiva" })).not.toBeChecked();
    await expect(laws.getByRole("button", { name: lawStarter })).toBeHidden();
    await expect(sites.getByRole("textbox", { name: "Websites", exact: true })).toBeHidden();

    await laws.getByRole("checkbox", { name: "Read the laws on Normattiva" }).check();
    await laws.getByRole("button", { name: lawStarter }).click();
    const topics = laws.getByRole("textbox", { name: "What people ask" });
    await expect(topics).toHaveCount(16);
    await expect(laws.getByRole("button", { name: lawStarter })).toBeDisabled();
    await laws.getByRole("button", { name: "Add an article" }).click();
    await expect(topics.last()).toBeFocused();
    await topics.last().fill(ARTICLE.topic);
    const links = laws.getByRole("textbox", { name: "Link to the article on Normattiva" });
    await links.last().fill(PASTED);
    await links.last().blur();
    await expect(links.last()).toHaveValue(ARTICLE.ref);
    await laws.getByRole("spinbutton", { name: "Articles read per conversation, at most" }).fill("4");

    await sites.getByRole("checkbox", { name: "Search the official websites" }).check();
    const websites = sites.getByRole("textbox", { name: "Websites", exact: true });
    await websites.fill("https://www.example.org/uffici");
    await sites.getByRole("button", { name: siteStarter }).click();
    await expect(sites.getByRole("button", { name: siteStarter })).toBeDisabled();
    await sites.getByRole("spinbutton", { name: "Searches per day, at most" }).fill("50");

    // The form pattern, on a laptop and on a phone (the rows one under the other there).
    for (const width of [1366, 390]) {
      await page.setViewportSize({ width, height: width > 400 ? 768 : 844 });
      expect(await audit(laws), `national laws at ${width} px`).toEqual([]);
      expect(await audit(sites), `official websites at ${width} px`).toEqual([]);
    }
    await page.setViewportSize({ width: 1366, height: 768 });

    // Saved: the console sends both whole, and the API keeps what it sent.
    const sent = page.waitForRequest((r) => r.method() === "PATCH" && new URL(r.url()).pathname === `/v1/admin/assistants/${assistant.id}`);
    await form.getByRole("button", { name: "Save" }).click();
    const body = (await sent).postDataJSON();
    await expect(form).toBeHidden();
    expect(body.lawSources).toMatchObject({ enabled: true, provider: "normattiva", perConversation: 4, perDay: 300 });
    expect(body.lawSources.articles).toHaveLength(17);
    expect(body.lawSources.articles[0]).toEqual({ topic: "Autocertificazione al posto dei certificati", ref: "urn:nir:presidente.repubblica:decreto:2000-12-28;445~art46" });
    expect(body.lawSources.articles.at(-1)).toEqual(ARTICLE);
    expect(body.officialSources).toMatchObject({ enabled: true, perConversation: 3, perDay: 50 });
    expect(body.officialSources.domains).toHaveLength(18);
    expect(body.officialSources.domains.slice(0, 2)).toEqual(["https://www.example.org/uffici", "normattiva.it"]);
    const saved = await api(request, "GET", `/assistants/${assistant.id}`);
    expect(saved.lawSources).toEqual(body.lawSources);
    // The API keeps a website by its name alone.
    expect(saved.officialSources).toEqual({ ...body.officialSources, domains: ["example.org", ...body.officialSources.domains.slice(1)] });

    // After a reload the form shows what was saved.
    await page.reload();
    ({ form, laws, sites } = await open());
    await expect(laws.getByRole("checkbox", { name: "Read the laws on Normattiva" })).toBeChecked();
    const shownTopics = laws.getByRole("textbox", { name: "What people ask" });
    await expect(shownTopics).toHaveCount(17);
    await expect(shownTopics.last()).toHaveValue(ARTICLE.topic);
    await expect(laws.getByRole("textbox", { name: "Link to the article on Normattiva" }).last()).toHaveValue(ARTICLE.ref);
    await expect(laws.getByRole("spinbutton", { name: "Articles read per conversation, at most" })).toHaveValue("4");
    await expect(sites.getByRole("checkbox", { name: "Search the official websites" })).toBeChecked();
    await expect(sites.getByRole("textbox", { name: "Websites", exact: true })).toHaveValue(saved.officialSources.domains.join("\n"));
    await expect(sites.getByRole("spinbutton", { name: "Searches per day, at most" })).toHaveValue("50");

    // Turned off and saved: the choices stay for when it is turned on again.
    await laws.getByRole("checkbox", { name: "Read the laws on Normattiva" }).uncheck();
    await expect(shownTopics).toHaveCount(0);
    await form.getByRole("button", { name: "Save" }).click();
    await expect(form).toBeHidden();
    const off = await api(request, "GET", `/assistants/${assistant.id}`);
    expect(off.lawSources).toEqual({ ...saved.lawSources, enabled: false });
    expect(off.officialSources).toEqual(saved.officialSources);
  } finally {
    await api(request, "DELETE", `/assistants/${assistant.id}`);
  }
});
