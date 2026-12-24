// Renders upgrades of this chart (helm template --is-upgrade --dry-run=server) against a stand-in for the Kubernetes
// API that holds a release's Deployments: one that would rename the release's resources stops, and says which value the
// release has (ga.keepInstalledName in templates/_helpers.tpl). Needs helm; CI runs it.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const chart = join(dirname(fileURLToPath(import.meta.url)), "..");
/** What the API says it serves: the kinds the chart renders, by group and version. */
const KINDS = {
  v1: ["ConfigMap", "Secret", "Service", "ServiceAccount"],
  "apps/v1": ["Deployment"],
  "autoscaling/v2": ["HorizontalPodAutoscaler"],
  "monitoring.coreos.com/v1": ["ServiceMonitor"],
  "networking.k8s.io/v1": ["Ingress", "NetworkPolicy"],
  "policy/v1": ["PodDisruptionBudget"],
};
const plural = (kind) => kind.toLowerCase().replace(/y$/, "ie").replace(/ss$/, "sse") + "s";
let deployments = [];
const asked = [];
const api = createServer((req, res) => {
  const path = new URL(req.url, "http://api").pathname;
  const send = (body, status = 200) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
  if (path === "/version") return send({ major: "1", minor: "35", gitVersion: "v1.35.0" });
  if (path === "/api") return send({ kind: "APIVersions", versions: ["v1"] });
  if (path === "/apis") {
    const groups = Object.keys(KINDS).filter((gv) => gv !== "v1").map((groupVersion) => {
      const [name, version] = groupVersion.split("/");
      return { name, versions: [{ groupVersion, version }], preferredVersion: { groupVersion, version } };
    });
    return send({ kind: "APIGroupList", apiVersion: "v1", groups });
  }
  const groupVersion = path.replace(/^\/apis?\//, "");
  if (KINDS[groupVersion]) {
    const resources = KINDS[groupVersion].map((kind) => ({ name: plural(kind), singularName: kind.toLowerCase(), namespaced: true, kind, verbs: ["get", "list"] }));
    return send({ kind: "APIResourceList", apiVersion: "v1", groupVersion, resources });
  }
  const [, name] = /^\/apis\/apps\/v1\/namespaces\/[^/]+\/deployments(?:\/([^/]+))?$/.exec(path) ?? [null, null];
  if (path.includes("/deployments")) asked.push(name ? "get" : "list");
  if (path.includes("/deployments") && !name) return send({ apiVersion: "apps/v1", kind: "DeploymentList", metadata: {}, items: deployments });
  const one = deployments.find((d) => d.metadata.name === name);
  return one ? send(one) : send({ kind: "Status", apiVersion: "v1", status: "Failure", reason: "NotFound", code: 404 }, 404);
});
await new Promise((ready) => api.listen(0, "127.0.0.1", ready));
const dir = mkdtempSync(join(tmpdir(), "ga-helm-"));
const kubeconfig = join(dir, "config");
writeFileSync(kubeconfig, JSON.stringify({
  apiVersion: "v1", kind: "Config", "current-context": "x",
  clusters: [{ name: "x", cluster: { server: `http://127.0.0.1:${api.address().port}` } }],
  contexts: [{ name: "x", context: { cluster: "x", user: "x", namespace: "default" } }],
  users: [{ name: "x", user: {} }],
}));

/** A Deployment of release `instance` labelled `label`, whose container `container` has the variables `env`. */
const deployment = (name, instance, label, container = "web", env = ["PORT", "RUN_WORKER"]) => ({
  apiVersion: "apps/v1", kind: "Deployment", metadata: { name, namespace: "default" },
  spec: {
    selector: { matchLabels: { "app.kubernetes.io/name": label, "app.kubernetes.io/instance": instance } },
    template: { spec: { containers: [{ name: container, env: env.map((v) => ({ name: v, value: "1" })) }] } },
  },
});
const helm = (...args) => new Promise((done) => {
  const p = spawn("helm", ["template", "rel", chart, "-f", join(chart, "ci", "full-values.yaml"), "--dry-run=server", "--disable-openapi-validation", "--kubeconfig", kubeconfig, ...args], { stdio: ["ignore", "ignore", "pipe"] });
  let err = "";
  p.stderr.on("data", (d) => { err += d; });
  p.on("close", (status) => done({ status, err }));
});

const other = deployment("rel-cache", "rel", "cache", "cache", []);
const UPGRADE = "--is-upgrade";
const cases = [
  ["a release that keeps its names", [deployment("rel-m-ai-a", "rel", "m-ai-a")], [UPGRADE], null],
  ["a release installed under another name, without it", [other, deployment("rel-assistant", "rel", "assistant")], [UPGRADE], "nameOverride=assistant"],
  ["the same with fullnameOverride: the same resource names, another selector", [deployment("site", "rel", "assistant")], [UPGRADE, "--set", "fullnameOverride=site"], "nameOverride=assistant"],
  ["the same, with it", [deployment("rel-assistant", "rel", "assistant")], [UPGRADE, "--set", "nameOverride=assistant"], null],
  ["the chart added to a release of others", [other, deployment("rel-web", "rel", "shop", "web", ["PORT"])], [UPGRADE], null],
  ["another release under another name", [deployment("two-assistant", "two", "assistant")], [UPGRADE], null],
  ["a new release", [deployment("rel-assistant", "rel", "assistant")], [], null],
];
let failed = 0;
for (const [what, there, args, refused] of cases) {
  deployments = there;
  asked.length = 0;
  const { status, err } = await helm(...args);
  // A release that keeps its names is looked up by name only: an account that may not list Deployments upgrades it.
  const listed = asked.includes("list");
  const ok = (refused ? status !== 0 && err.includes(refused) : status === 0) && (args[0] !== UPGRADE || asked.length > 0) && !(what === cases[0][0] && listed);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}: ${refused ? "stops" : "goes on"}${ok ? "" : ` (exit ${status}, asked ${asked.join(", ") || "nothing"}) ${err.slice(-600)}`}`);
}
api.close();
rmSync(dir, { recursive: true, force: true });
process.exitCode = failed ? 1 : 0;
