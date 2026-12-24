// The web app manifest of the page as the browser reads it (e2e/console-home-screen.spec.js, console-next-home-screen.spec.js).
export async function readManifest(page) {
  const cdp = await page.context().newCDPSession(page);
  const { data, errors } = await cdp.send("Page.getAppManifest");
  const { installabilityErrors } = await cdp.send("Page.getInstallabilityErrors");
  return {
    manifest: JSON.parse(data),
    // A test's window is a private one, where nothing is installed.
    errors: [...errors.map((e) => e.message), ...installabilityErrors.map((e) => e.errorId).filter((id) => id !== "in-incognito")],
  };
}
