/**
 * Presses an action of the open request where it stands: in its row, or behind «⋯» where the row has no room (a phone).
 * `shown`: the page with the request.
 */
export async function pressAction(shown, name) {
  const row = shown.locator(".ib-head-top");
  await row.locator(".ib-main").waitFor();
  const button = row.locator(".ib-buttons").getByRole("button", { name, exact: true });
  if (await button.isVisible()) return button.click();
  await row.getByRole("button", { name: /^Altre azioni per / }).click();
  await row.getByRole("menuitem", { name, exact: true }).click();
}
