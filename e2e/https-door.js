// https before a test server, as Caddy stands before it where install.sh puts it: a certificate made for this run (by
// openssl, valid two days, its key never kept) and every request passed on, answers streamed as they come.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { request } from "node:http";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";

export async function httpsDoor(host, port, to) {
  const dir = mkdtempSync(join(tmpdir(), "m-ai-a-e2e-door-"));
  const [key, cert] = [join(dir, "key.pem"), join(dir, "cert.pem")];
  let door;
  try {
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", `/CN=${host}`, "-addext", `subjectAltName=DNS:${host}`, "-keyout", key, "-out", cert], { stdio: "pipe" });
    door = createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => {
      const headers = { ...req.headers, "x-forwarded-proto": "https", "x-forwarded-host": host, "x-forwarded-for": req.socket.remoteAddress };
      const passed = request({ host: "127.0.0.1", port: to, method: req.method, path: req.url, headers }, (answer) => {
        res.writeHead(answer.statusCode, answer.headers);
        answer.pipe(res);
      });
      passed.on("error", () => (res.headersSent ? res.destroy() : res.writeHead(502).end()));
      res.on("close", () => passed.destroy());
      req.pipe(passed);
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  await new Promise((resolve, reject) => door.once("error", reject).listen(port, "127.0.0.1", resolve));
  return () =>
    new Promise((resolve) => {
      door.close(resolve);
      door.closeAllConnections();
    });
}
