import { readFileSync, writeFileSync } from "node:fs";
const [phase, name, base, dir, pub] = process.argv.slice(2);
const key = /\b(?:ga|ea)_admin_\S+/.exec(readFileSync(`${dir}/seed.txt`, "utf8"))[0];
const say = (w, x) => console.log(`UP ${name}/${phase} ${w}: ${typeof x === "string" ? x : JSON.stringify(x)}`);
const ok = (w, got, want) => { const same = JSON.stringify(got) === JSON.stringify(want); if (!same) process.exitCode = 1; say(same ? `ok   ${w}` : `BAD  ${w}`, same ? "" : { got, want }); };
const http = async (m, p, body, token = key, origin) => { const r = await fetch(base + p, { method: m, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(origin ? { origin } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }); const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; } return { status: r.status, body: j }; };
const A = (m, p, b) => http(m, "/v1/admin" + p, b);
const rows = async (p) => { const { body } = await A("GET", p); return Array.isArray(body) ? body : (body.items ?? []); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const chat = async (widgetId, n, origin, q = "Orari?") => { const s = await http("POST", "/v1/sessions", { widgetId, anonymousId: `visitor-${String(n).padStart(20, "0")}` }, null, origin); if (s.status !== 201) return s.status; const c = await http("POST", "/v1/conversations", {}, s.body.token, origin); const r = await http("POST", `/v1/conversations/${c.body.id}/runs`, { content: q }, s.body.token, origin); await wait(150); return r.status; };
const file = `${dir}/${name}.json`;
const publicConfig = async (id) => { const r = await http("GET", `/v1/widgets/${id}/config`, undefined, null, new URL(pub).origin); return r.status === 200 ? r.body : r.status; };
if (phase === "before") {
  say("version", (await http("GET", "/healthz")).body.version);
  await A("PUT", "/settings/installation", { language: "it", organization: "Ente" });
  const [w, as, src, ev] = await Promise.all(["/widgets", "/assistants", "/sources", "/evals"].map(rows));
  say("made by the seed", [w.length, as.length, src.length, ev.length]);
  const st = { seedWidget: w[0].id };
  if (name === "live") {
    const { body: s } = await A("POST", "/sources", { name: "Sito dell'ente", type: "manual" });
    await A("PUT", `/sources/${s.id}/documents`, { externalId: "orari", title: "Orari", content: "Lo sportello è aperto il lunedì." });
    const { body: own } = await A("POST", "/assistants", { name: "Sportello", sourceIds: [s.id] });
    const { body: site } = await A("POST", "/widgets", { assistantId: own.id, name: "Sito", allowedOrigins: ["https://www.example.org"] });
    // A second site on the assistant the setup made, and a source of an example site read by their own assistant.
    const { body: site2 } = await A("POST", "/widgets", { assistantId: as[0].id, name: "Secondo sito", allowedOrigins: ["https://due.example.org"] });
    // Changed and given back its first words.
    await A("PATCH", `/assistants/${as[1].id}`, { greeting: "Ciao" }); await A("PATCH", `/assistants/${as[1].id}`, { greeting: as[1].greeting });
    // A question of theirs, and a page rewritten, among the example sites.
    await A("POST", `/evals/${ev[3].id}/cases`, { cases: [{ question: "Domanda dell'ente?" }] });
    const docs = await rows(`/sources/${src[4].id}/documents`);
    await A("PUT", `/sources/${src[4].id}/documents`, { externalId: docs[0].externalId, title: docs[0].title, content: "Pagina riscritta dall'ente." });
    say("questions", [await chat(site.widget.id, 1, "https://www.example.org"), await chat(site2.widget.id, 2, "https://due.example.org"), await chat(w[2].id, 3, new URL(pub).origin)]);
    Object.assign(st, { site: site.widget.id, own: own.id, changed: { suite: ev[3].name, source: src[4].name, assistant: as[1].name } });
    st.config = await publicConfig(site.widget.id);
  } else if (name === "path") {
    // One whose own pages are in the first source, and whose pages use the first widget as it was given.
    for (let i = 0; i < 3; i++) await A("PUT", `/sources/${src[0].id}/documents`, { externalId: `servizio-${i}`, title: `Servizio ${i}`, content: `Il servizio ${i} si chiede allo sportello ${i}.` });
    const r = []; for (let i = 0; i < 8; i++) r.push(await chat(w[0].id, i, "https://www.example.org", `Dove chiedo il servizio ${i % 3}?`)); say("questions from the organization's site", r);
  } else say("nothing changed by anybody; questions", [await chat(w[0].id, 1, new URL(pub).origin)]);
  const ov = await A("GET", "/overview?days=30"); st.nobody = ov.body.attention.nobodyAlerted; say("nobodyAlerted", st.nobody);
  writeFileSync(file, JSON.stringify(st));
} else {
  const st = JSON.parse(readFileSync(file, "utf8"));
  say("version", (await http("GET", "/healthz")).body.version);
  const lists = Object.fromEntries(await Promise.all(["/widgets", "/assistants", "/sources", "/evals"].map(async (p) => [p, await rows(p)])));
  say("in the lists / marked", Object.entries(lists).map(([p, l]) => `${p} ${l.length}/${l.filter((x) => x.example).length}`));
  if (st.config) say("public answer of their site the same", JSON.stringify(await publicConfig(st.site)) === JSON.stringify(st.config));
  if (phase === "after" || phase === "again") {
    const { body: s } = await A("GET", "/setup");
    say("steps not done", s.steps.filter((x) => !x.done).map((x) => x.id)); say("quickSetup", s.quickSetup);
    say("offered", s.examples && { offered: s.examples.offered, n: s.examples.remove.length, conversations: s.examples.conversations, stay: s.examples.stay });
    if (st.changed) say("changed by them, yet marked", ["/evals", "/sources", "/assistants"].flatMap((p) => lists[p].filter((x) => x.example && Object.values(st.changed).includes(x.name)).map((x) => `${p} ${x.name}`)));
    const nobody = (await A("GET", "/overview?days=30")).body.attention.nobodyAlerted; say("nobodyAlerted", nobody);
    const marked = ["/widgets", "/assistants", "/sources", "/evals"].map((p) => lists[p].filter((x) => x.example).length);
    if (name === "days") ok("where conversations are kept 30 days, an older installation's first widget, its assistant and source are the organization's; the example sites are not", marked, [14, 14, 14, 14]);
    if (name === "small") ok("an untouched installation is recognised whole", marked, [15, 15, 15, 14]);
    if (st.changed) ok("nothing they changed is marked", ["/evals", "/sources", "/assistants"].flatMap((p) => lists[p].filter((x) => x.example && Object.values(st.changed).includes(x.name)).map((x) => x.name)), []);
    if (name === "path") {
      ok("the widget its visitors use, its assistant and source are the organization's", [lists["/widgets"], lists["/assistants"], lists["/sources"]].map((l) => l[0].example ?? false), [false, false, false]);
      ok("nobody is told of a request: still said", nobody, st.nobody);
      ok("the steps are over", s.inUse, true);
      ok("the widget is not offered for deletion", s.examples.remove.some((x) => x.id === st.seedWidget), false);
    }
    if (phase === "again") {
      const r = await A("DELETE", `/examples?revision=${s.examples?.revision ?? "x"}`); ok("the rest goes", r.status, 200); say("removal", [r.status, r.body.removed?.length, r.body.error?.message]);
      const left = await Promise.all(["/widgets", "/assistants", "/sources", "/evals", "/conversations"].map(rows)); say("left", left.map((l) => l.length + " " + l.slice(0, 5).map((x) => x.name ?? "").join("|")));
      if (st.site) say("their site answers", [await chat(st.site, 90, "https://www.example.org")]); if (name === "path") ok("the organization's page still answers, its conversations are there", [await chat(st.seedWidget, 91, "https://www.example.org"), (await rows("/conversations")).length >= 8], [202, true]);
      if (name === "live") ok("their question and page left", [(await rows("/evals")).some((x) => x.name === st.changed.suite), (await rows("/sources")).some((x) => x.name === st.changed.source)], [true, true]);
    }
  } else if (phase === "back") { if (name === "live") { await A("PATCH", `/widgets/${st.seedWidget}`, { name: "Rinominato con la versione di prima" }); say("renamed with the older version", "done"); } }
}
