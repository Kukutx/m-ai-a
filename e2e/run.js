// What one run of the browser tests uses, read by playwright.config.js, e2e/start-server.mjs and the tests alike, so that
// runs side by side on one machine never meet:
// - E2E_DATABASE_URL is required. A run drops and recreates that database, and the one of the same name with
//   `_preview`, so no address is guessed: a PostgreSQL on its usual port may hold another program's data.
// - E2E_PORT, E2E_PREVIEW_PORT and E2E_REACT_ADMIN_PORT are its ports. Without E2E_PORT the run takes three free ones;
//   with it alone, the next two. They are written back to the environment, which the run's workers and servers inherit.
import { execFileSync } from "node:child_process";

const given = process.env.E2E_DATABASE_URL?.trim();
if (!given) {
  throw new Error(
    "E2E_DATABASE_URL is not set. The browser tests drop and recreate that database: give them one of their own, " +
      'with "e2e" in its name, e.g. E2E_DATABASE_URL=postgres://user:password@host:port/m_ai_a_e2e',
  );
}
const name = decodeURIComponent(new URL(given).pathname.slice(1));
// The database is dropped and recreated, so refuse any name that does not mark it as a test database.
if (!/^[a-z0-9_]*e2e[a-z0-9_]*$/.test(name)) throw new Error(`E2E_DATABASE_URL must name a throwaway database with "e2e" in its name, not ${name}`);

/** The run's database (the preview server's adds `_preview`). */
export const databaseUrl = given;

/** Free ports from the system, held together until all are known, so they differ. */
function freePorts(n) {
  const script =
    "const net=require('node:net'),n=Number(process.argv[1]),open=[];" +
    "for(let i=0;i<n;i++){const s=net.createServer();s.listen(0,()=>{open.push(s);" +
    "if(open.length===n){console.log(open.map((x)=>x.address().port).join(' '));for(const x of open)x.close()}})}";
  return execFileSync(process.execPath, ["-e", script, String(n)], { encoding: "utf8" }).trim().split(" ").map(Number);
}

const env = process.env;
const [main, preview, reactAdmin] = env.E2E_PORT ? [0, 1, 2].map((i) => Number(env.E2E_PORT) + i) : freePorts(3);
env.E2E_PORT ||= String(main);
env.E2E_PREVIEW_PORT ||= String(preview);
env.E2E_REACT_ADMIN_PORT ||= String(reactAdmin);

/** The product's server, the new console's preview server (e2e/preview.js), the example admin panel (react-admin.spec.js). */
export const ports = { main: Number(env.E2E_PORT), preview: Number(env.E2E_PREVIEW_PORT), reactAdmin: Number(env.E2E_REACT_ADMIN_PORT) };
