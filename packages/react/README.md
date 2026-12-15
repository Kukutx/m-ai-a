# @m-ai-a/react

The [m-ai-a](https://github.com/Kukutx/m-ai-a) assistant in a React app, such as an admin panel: a `<MAiA>` component (inline in a side panel, or the floating button) and a `useMAiA()` hook. React 18 and 19, StrictMode and server rendering (Next.js App Router) included.

```tsx
import { MAiA, useMAiA } from "@m-ai-a/react";

<MAiA server="https://assistant.example.com" widget="wgt_…" inline style={{ height: "100%" }} />;

const maia = useMAiA();
maia.ask("How do I export the invoices?");
```

Install, props, the hook, page tools, signed-in users, Next.js and CSP: [docs/react.md](https://github.com/Kukutx/m-ai-a/blob/main/docs/react.md). Apache-2.0.
