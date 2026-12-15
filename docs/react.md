# React: `@m-ai-a/react`

The assistant in a React app, such as an admin panel or a back office: a `<MAiA>` component that shows the chat inline in a box of the page (a side panel) or as the floating button, and a `useMAiA()` hook for the rest of the app (open it, ask a question, sign the user in, pass the current screen, let the assistant act in the page).

It is a thin layer over the same widget as the script tag: same options, same console settings, same API. React 18 and 19, with server rendering (Next.js App Router included). A running example: [examples/react-admin](../examples/react-admin/README.md).

Contents: [Install](#install) · [Use](#use) · [Props](#props) · [The hook](#the-hook) · [Page tools](#page-tools) · [Signed-in users](#signed-in-users) · [Next.js](#nextjs) · [Content Security Policy](#content-security-policy) · [How it loads and goes](#how-it-loads-and-goes)

## Install

Each assistant server hands out the package of its own version, next to the widget:

```sh
npm install https://assistant.example.com/widget/m-ai-a-react.tgz
```

That address always serves the server's current version, so after the server is upgraded the file changes and a lockfile that recorded the old one stops installing. For a project with a lockfile, install a fixed version instead, from the GitHub release of that version:

```sh
npm install https://github.com/Kukutx/m-ai-a/releases/download/v<version>/m-ai-a-react-<version>.tgz
```

or keep the file in the repository (`npm install ./vendor/m-ai-a-react-<version>.tgz`). pnpm and yarn take the same addresses. The package is not on the npm registry yet; once it is, `npm install @m-ai-a/react`.

React (`react` 18 or 19) is a peer dependency: the app's own React is used. The package has no other dependencies and ships ES modules with TypeScript types.

## Use

In a side panel, always open, without the floating button:

```tsx
import { MAiA } from "@m-ai-a/react";

export function AssistantPanel() {
  return (
    <aside className="assistant-panel" aria-label="Assistant" style={{ width: 360, display: "flex", flexDirection: "column" }}>
      <MAiA server="https://assistant.example.com" widget="wgt_…" inline style={{ flex: 1, minHeight: 0 }} />
    </aside>
  );
}
```

Inline, the chat has a frame of its own (a border and rounded corners). Docked to the edges of a side panel that has its own border (as in the example), leave it out with two of the widget's [design tokens](theming.md#design-tokens), set on the widget's element in your stylesheet: `.assistant-panel [data-m-ai-a] { --ga-inline-radius: 0; --ga-inline-border: none }` (servers 1.0.50 and later).

As the floating button, anywhere in the app (it renders nothing of its own):

```tsx
<MAiA server="https://assistant.example.com" widget="wgt_…" locale="it" />
```

The widget must allow the app's address: **Allowed websites** of the widget in the console (for local development add `http://localhost:5173` or the port you use).

## Props

| Prop | Meaning |
| --- | --- |
| `server` | The assistant server, e.g. `https://assistant.example.com` (required). An address that is not `http:` or `https:` starts nothing, with a warning in the console. |
| `widget` | The widget's id, `wgt_…`, from **Widgets** in the console (required). |
| `inline` | Draw the chat inside the component's box, always open, without the floating button. Give the box a height, or let a flex column size it (`flex: 1; min-height: 0`). |
| `id`, `className`, `style` | For the inline box. |
| `nonce` | The page's CSP nonce, see [below](#content-security-policy). |
| `locale`, `mode`, `preset`, `accentColor`, `accentProbe`, `icon`, `iconUrl`, `position`, `launcher`, `launcherLabel`, `launcherShape`, `teaser`, `teaserDelay`, `open`, `zIndex`, `zIndexOpen`, `offsetX`, `offsetY`, `storage`, `pageContext`, `messageContent`, `strings`, `apiBase` | The script tag's options in camelCase ([website integration](guide/en/website-integration.md#options-on-the-page)). Each one left out keeps the console's setting. |

A changed prop starts the widget again with the new options (the conversation is kept in the browser and comes back). Write objects such as `strings` as constants or with `useMemo` only if you like: the component compares their content, not their identity.

## The hook

`useMAiA()` returns the same object in every component and render, so it can go into effect dependencies without re-running them. It works anywhere in the app, also outside the component that renders `<MAiA>`.

| Method | What it does |
| --- | --- |
| `open()`, `close()`, `toggle()` | The chat panel of the floating button. |
| `ask(question)` | Opens the chat and sends the question. |
| `showHelp({ articleId?, query? })` | The help tab, on an article or a search. |
| `search(query, { limit? })` | Searches the assistant's knowledge; a promise of `{ index, documentId, title, url, snippet }[]`. |
| `setContext({ attributes })` | Short labels sent with every question (`{ page: "invoice", invoice: "F-2041" }`): what the user is looking at. Merged with what was set before; never personal data. |
| `identify(provider \| null)` | The signed-in user, see [below](#signed-in-users). |
| `registerTool(tool)` | Lets the assistant act in the page; returns the function that removes the tool. |
| `unregisterTool(name)` | Removes a tool. |
| `on(event, fn)` | `ready`, `open`, `close`, `message`, `error`, `handoff`, `tool`, `feedback`, `reset`; returns the function that stops listening. |

Calls made while the widget is still loading wait for it. Tools, listeners, context and the identity stay set when the widget starts again (a changed prop, the panel closed and opened) and need no second call. With no `<MAiA>` on the page, a call waits up to 3 seconds for one (a panel opened in the same step is rendered just after it), then it is dropped with a warning in the console, and `search` is rejected. `close()` with no chat open does nothing. During server rendering the hook does nothing.

## Page tools

A page tool runs in the user's browser, with the app's own session and data: open a record, read the current selection, fill a form. The arguments are typed:

```tsx
import { useMAiA } from "@m-ai-a/react";
import { useEffect } from "react";

function useOpenInvoiceTool(navigate: (path: string) => void) {
  const maia = useMAiA();
  useEffect(
    () =>
      maia.registerTool<{ id: string }>({
        name: "open_invoice",
        description: "Opens an invoice on screen. Use it when the user asks to see an invoice, by its number (F-2041).",
        parameters: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
        handler: ({ id }) => {
          navigate(`/invoices/${encodeURIComponent(id)}`);
          return { opened: true, id };
        },
      }),
    [maia, navigate],
  );
}
```

While it runs, the chat shows the first sentence of `description` (up to 60 characters) as a step, so start with a short one. What the handler returns (text or JSON) goes back to the assistant; a thrown error is reported to it. A tool does only what the user could already do in the app: the assistant is told about the tool by the page, so the server treats it like any input from the browser. Details: [page tools](tools.md#page-tools).

## Signed-in users

1. Your backend signs a short-lived token (HS256 JWT, at most one hour) for the signed-in user with the widget's **identity secret**, and serves it at an address of your own, e.g. `GET /api/assistant-token`. The secret stays on the server; never in the app's code or bundle. Claims and examples in several languages: [identity](identity.md), and a Node.js endpoint without dependencies in [examples/token-endpoint](../examples/token-endpoint/).
2. The app passes a function that fetches it:

```tsx
const maia = useMAiA();
useEffect(() => {
  maia.identify(user ? () => fetch("/api/assistant-token", { credentials: "include" }).then((r) => (r.ok ? r.text() : null)) : null);
}, [maia, user?.id]);
```

The widget calls the function whenever it needs a session. `identify(null)` on sign-out: the conversation of the signed-in user is dropped from the browser and the next one starts anonymous (or with the sign-in message, on a widget for signed-in users only). The example's development server signs a token for a made-up user ([dev-token.mjs](../examples/react-admin/dev-token.mjs)), only to show the flow.

## Next.js

The package starts with `"use client"` and touches no browser object when it is imported, so `<MAiA>` can be placed straight in a server component, such as the root layout of the App Router:

```tsx
// app/layout.tsx
import { MAiA } from "@m-ai-a/react";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        {children}
        <MAiA server="https://assistant.example.com" widget="wgt_…" />
      </body>
    </html>
  );
}
```

On the server it renders nothing (floating button) or the empty inline box; the widget starts in the browser after hydration. `useMAiA()` is a hook, so it goes in client components (`"use client"`). The Pages Router and other server renderers work the same way.

## Content Security Policy

The component adds `<server>/widget/loader.js` to the page and sets `window.MAiAConfig` from JavaScript, so the page needs no inline script for it. A CSP must allow the assistant server for scripts and requests, as for the script tag ([security](security.md#host-pages-and-content-security-policy)):

```text
script-src  'self' https://assistant.example.com
connect-src 'self' https://assistant.example.com
```

With nonces, pass the page's nonce as `nonce`: it is put on the loader's script tag and on what the loader adds. With `'strict-dynamic'`, the loader is trusted because the app's own (trusted) bundle adds it. Styles need no `'unsafe-inline'`.

## How it loads and goes

- One widget per page. The first `<MAiA>` mounted shows it; another one warns in the console and takes over when the first is unmounted.
- The loader script is added once. React's StrictMode (effects run twice in development) and several components do not load it twice.
- Unmounting the last `<MAiA>` removes the widget from the page, with its listeners and its `window.MAiA`. Mounting one again starts the widget again from the script already loaded, with the conversation kept in the browser. Servers before 1.0.50 have no way to start it again, so there the script is loaded once more, and a widget removed while it still loads may finish loading out of sight: use a server of 1.0.50 or later.
- A `<MAiA>` unmounted while the loader is still on its way leaves nothing on the page, but the loader, once there, still asks the server for the widget's settings once (one request, nothing shown).
- Changing `server` needs a page reload (a warning says so); changing `widget` or an option does not. While `widget` is empty (an id still being fetched), nothing starts.
- Use either the script tag or `<MAiA>` on a page. A page that has the widget's own script tag keeps that widget: `<MAiA>` leaves it as it is (a warning says so), and the hook works with it. If that tag is still loading when `<MAiA>` mounts, `<MAiA>` waits for it (3 seconds at most) before it adds its own.
- The inline box must be in the page's document: a box inside a shadow root (a web component's) is not supported, as the loader looks for it in the document.
- One copy of the package per page: a second copy (a micro-frontend that bundles its own) loads the script again and does not know what the first one does. Let the shell share one copy.
