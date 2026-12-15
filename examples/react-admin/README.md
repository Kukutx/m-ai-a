# Example: a back office with the assistant in a side panel

A small admin panel (Vite + React) with the m-ai-a assistant through [`@m-ai-a/react`](../../docs/react.md): a sidebar, a table of tickets, a ticket page, and the chat inline in a 360px column (on a phone or a narrow window: a sheet over the page, closed with the same button). It shows the parts a real panel needs:

- `<MAiA inline>` in the side panel; the **Assistant** button in the top bar unmounts and mounts it again;
- `identify()` with a token for the signed-in user (a fake one, Ada Example, from `dev-token.mjs`);
- `setContext()` with the page and the ticket on screen;
- `registerTool()`: `open_ticket`, which the assistant can use to open a ticket on screen;
- `ask()` from the ticket page.

## Run it

1. A server: from the repository root, `./scripts/dev.sh` (or any m-ai-a server you can change).
2. In the console, **Deploy → Widgets → New widget**: add `http://localhost:5173` to **Allowed websites**, and keep the **identity secret** it shows once.
3. In this folder, copy `.env.example` to `.env.local` and fill in the server address, the widget id and that secret. The secret is only read by the dev server's token script: use the widget of a local or test server, never a production one.
4. From the repository root: `pnpm install`, `pnpm --filter @m-ai-a/react build`, then `pnpm --filter m-ai-a-example-react-admin dev`, and open `http://localhost:5173`.

Without the secret the token script answers 401 and the chat is anonymous. Without a model connected, answers quote the knowledge; `open_ticket` is used only by a model that calls tools.
