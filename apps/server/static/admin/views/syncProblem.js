// ------------------------------------------------------------------ why a source could not be read, in words
import { plural, tx } from "../lib/i18n.js";
import { address, fmtNumber, h } from "../lib/ui.js";
import { sentences } from "../lib/readiness.js";

/** What to ask for when a site's robots.txt closes it, with the name to write there (`reader`, from the server). */
export const allowReader = (reader) => (reader ? tx("Ask whoever runs the site to allow this assistant in that file, where its name is {0}.", reader) : tx("Ask whoever runs the site to allow this assistant in that file."));

/** What is wrong and what to do (`said`, `todo`), with the reader's name in one piece: somebody copies it into a file. */
export const problemText = ({ said, todo, reader }) => {
  const text = sentences(said, todo);
  return reader ? text.split(reader).flatMap((part, i) => (i ? [h("span", { class: "in-one", text: reader }), part] : [part])) : [text];
};

/**
 * Why a sync failed (a source's `syncError`), or would fail (`checking`: an address looked at before it is saved, which
 * has no Edit and no Sync yet): `said`, `todo` and the address it is about. Null without a code, or for a later one.
 */
export function syncProblem(e, type, { checking = false } = {}) {
  if (!e) return null;
  const p = e.params ?? {};
  const url = p.url;
  const again = checking ? tx("Try again later; if it keeps happening, ask whoever runs the site.") : tx("Sync again later; if it keeps happening, ask whoever runs the site.");
  const wrong = checking ? tx("Check the address.") : tx("Check the address (Edit).");
  const right = checking ? tx("Check the address; if it is right, ask whoever runs the site.") : tx("Check the address (Edit); if it is right, ask whoever runs the site.");
  switch (e.code) {
    case "site_unreachable":
      switch (p.reason) {
        case "timeout":
          return { said: tx("The address did not answer in time."), todo: again, url };
        case "refused":
          return { said: tx("The address refused the connection."), todo: right, url };
        case "not_found":
          return { said: tx("The address does not exist: its name was not found."), todo: wrong, url };
        case "lookup_failed":
          return { said: tx("The name of the address could not be looked up for now."), todo: again, url };
        case "closed":
          return { said: tx("The address closed the connection before answering."), todo: again, url };
        case "no_route":
          return { said: tx("The address cannot be reached from this server."), todo: tx("Check that the site is public; if it is, ask whoever manages this server."), url };
        case "tls":
          return { said: tx("The secure connection failed: the certificate of the site is not valid."), todo: tx("Ask whoever runs the site to renew or fix its certificate."), url };
        default:
          return { said: tx("The address could not be reached."), todo: right, url };
      }
    case "private_network":
      return { said: tx("The address is on a private or local network, which this server does not read."), todo: tx("Ask whoever manages the server to allow it."), url };
    case "reserved_address":
      return { said: tx("The address is reserved for the server's own services and is never read."), todo: wrong, url };
    case "address_not_allowed":
      return p.reason === "credentials"
        ? { said: tx("The address, or one the site leads to, has a user name and password in it, which are never sent."), todo: tx("Enter the address without them: a site that needs a sign-in cannot be read this way.") }
        : { said: tx("The address, or one the site leads to, is not a web address (http or https)."), todo: right };
    case "http_status":
      if (p.status === 401 || p.status === 403) {
        const headers = type === "api" || type === "suggestions";
        return { said: tx("The address refused access (error {0}).", p.status), todo: headers ? tx("Check the headers with the API key or token (Edit).") : tx("Check that the page is public."), url };
      }
      if (p.status === 404 || p.status === 410) return { said: tx("The address was not found (error {0}).", p.status), todo: checking ? wrong : tx("Check the address (Edit); if the site moved it, enter the new one."), url };
      if (p.status >= 500) return { said: tx("The server there answered with error {0}.", p.status), todo: again, url };
      return { said: tx("The address answered with error {0}.", p.status), todo: wrong, url };
    case "robots_unreachable":
      return { said: tx("The site's robots.txt answered with error {0}, so its rules are unknown and no page was read.", p.status), todo: again, url };
    case "robots_closed":
      return {
        said: tx("The site asks automatic programs not to read its pages (its robots.txt file), and this assistant follows it: nothing was read."),
        todo: allowReader(p.reader),
        reader: p.reader,
        url,
      };
    case "needs_javascript":
      return {
        said: tx("The site shows its content only with JavaScript, which a sync does not run: there is no text to read."),
        todo: tx("Ask whoever runs the site whether an API gives the same content (then add it as an API source), or upload the documents you need."),
        url,
      };
    case "noindex":
      return {
        said: plural(
          p.pages,
          tx("The page read asks search engines and assistants not to use it (noindex): nothing was read."),
          tx("The {0} pages read ask search engines and assistants not to use them (noindex): nothing was read.", fmtNumber(p.pages)),
        ),
        todo: tx("If the content is for everyone, ask whoever runs the site to take noindex away."),
      };
    case "throttled":
      return { said: tx("The address kept asking to wait (error {0}), also after the sync waited and tried again.", p.status), todo: tx("Sync again later, or less often.") };
    case "no_pages":
      return p.failed
        ? { said: plural(p.failed, tx("No page could be read: 1 failed."), tx("No page could be read: {0} failed, for different reasons.", fmtNumber(p.failed))), todo: right }
        : { said: tx("The pages read have no text to keep: they are too short, or not documents."), todo: checking ? tx("Use an address that leads to pages with text.") : tx("Check the address (Edit): it should lead to pages with text.") };
    case "not_json":
      return { said: tx("The address did not return JSON."), todo: tx("Check that it is the API's address, not a web page (Edit).") };
    case "items_not_found":
      return {
        said: p.path ? tx("No list of items was found at the items path {0}.", p.path) : tx("The response is not a list of items."),
        todo: tx("Check the items path (Edit); leave it empty when the response is the list itself."),
      };
    case "no_text":
      return { said: tx("{0} of {1} items have no text in the content fields, so nothing was changed.", fmtNumber(p.items), fmtNumber(p.total)), todo: tx("Check the content fields (Edit): the API may have renamed them.") };
    case "list_empty":
      if (checking) return { said: p.listedBy === "llms_txt" ? tx("This llms.txt lists no pages.") : tx("This sitemap lists no pages."), todo: wrong };
      return {
        said:
          p.listedBy === "sitemap"
            ? tx("The sitemap listed no pages, so nothing was removed.")
            : p.listedBy === "llms_txt"
              ? tx("llms.txt listed no pages, so nothing was removed.")
              : tx("The API listed no items, so nothing was removed."),
      };
    case "list_incomplete":
      return { said: tx("A page of the list could not be read, and the pages read listed nothing: nothing was changed."), todo: again };
    case "feed_empty":
      return { said: tx("The feed answered no items, so its last items were kept."), todo: tx("Sync again later; if it stays empty, ask whoever runs the feed.") };
    case "feed_no_text":
      return { said: tx("None of the {0} items has a text in the field {1}, so the last items were kept.", fmtNumber(p.items), p.field), todo: tx("Check the text field (Edit).") };
    case "settings_missing":
      return { said: tx("The source has no address or settings to read it with."), todo: tx("Enter them (Edit).") };
    case "headers_unreadable":
      return { said: tx("The saved headers cannot be read: they were saved under another server key."), todo: tx("Enter them again (Edit).") };
    case "headers_need_https":
      return { said: tx("Headers are set and the address starts with http://, so they would travel unencrypted: nothing was sent."), todo: tx("Use the https:// address (Edit).") };
    case "stopped":
      return { said: tx("The sync stopped before it finished."), todo: tx("Sync again; for a very large source, lower the page limit.") };
    default:
      return null;
  }
}

/** The same as an element: the sentences, and the address under them. Null when there are no words for it. */
export function problemLines(e, type, options) {
  const p = syncProblem(e, type, options);
  return p ? h("div", { class: "small" }, ...problemText(p), p.url ? h("div", { class: "muted" }, address(p.url)) : null) : null;
}
