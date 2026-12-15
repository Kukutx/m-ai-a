// Dev only: GET /api/assistant-token answers a short-lived token for a fake signed-in user, Ada Example, signed with
// MAIA_IDENTITY_SECRET (in .env.local or the environment: the identity secret of a widget on a local or test server).
// A real panel makes the token on its own backend, for the user of its own session (docs/identity.md). Without the
// secret it answers 401, and the chat is anonymous.
import { createHmac } from "node:crypto";
import { loadEnv } from "vite";

const b64url = (s) => Buffer.from(s).toString("base64url");

export function devToken() {
  let secret = "";
  const handle = (req, res, next) => {
    if (req.url !== "/api/assistant-token") return next();
    res.setHeader("Cache-Control", "no-store");
    if (!secret) {
      res.statusCode = 401;
      return res.end();
    }
    const now = Math.floor(Date.now() / 1000);
    const head = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
    const body = b64url(JSON.stringify({ sub: "demo-ada", name: "Ada Example", iat: now, exp: now + 600 }));
    const sig = createHmac("sha256", secret).update(`${head}.${body}`).digest("base64url");
    res.setHeader("Content-Type", "text/plain");
    res.end(`${head}.${body}.${sig}`);
  };
  return {
    name: "m-ai-a-dev-token",
    // Only the dev server has it: `vite build` puts nothing of it in the panel, and `vite preview` does not answer it.
    apply: "serve",
    configResolved: (config) => {
      secret = loadEnv(config.mode, config.envDir || config.root, "MAIA_").MAIA_IDENTITY_SECRET ?? "";
    },
    configureServer: (server) => void server.middlewares.use(handle),
  };
}
