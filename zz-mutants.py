# Each rule broken once on purpose; the test named must fail (it ran), or the mutant survived. Run from the repository's root.
import subprocess, re, sys, os
S="apps/server/src/"
EX=["--filter","@m-ai-a/server","exec","vitest","run"]
CO=["--filter","@m-ai-a/console","exec","vitest","run"]
ex="test/examples.test.ts"
PW=["exec","playwright","test","--project=desktop","--reporter=line"]
fd="e2e/first-day.spec.js"
A="apps/server/static/admin/"
def T(p): return [*EX,"-t",p]
P=S+"examples/"
SC="apps/console/src/pages/overview/SetupCard.tsx"
Q="apps/console/src/pages/overview/RemoveExamplesDialog.tsx"
OV="apps/console/src/pages/overview/OverviewPage.tsx"
ct=["test/setup-card.test.tsx"]
FD=lambda p:[*PW,"-g",p]
M=[
 # what a person did is theirs (review, M1)
 ("mark: a changed item stays an example", P+"marks.ts", "stored.items[x.id]!.at === x.at && (stored", "(stored", T("whoever changes an example"), [ex]),
 ("mark: a page added to a source goes unseen", P+"marks.ts", " && (stored.items[x.id]!.docs ?? null) === x.docs;", ";", T("whoever changes an example"), [ex]),
 ("mark: an assistant that reads a source of theirs is an example", P+"marks.ts", "untouched.filter((x) => x.reads.every((id) => sources.has(id)))", "untouched", T("whoever changes an example"), [ex]),
 ("mark: another organization's list is added to", P+"marks.ts", "CASE WHEN instance_settings.value->>'tenantId' = ${tenantId}\n", "CASE WHEN true OR instance_settings.value->>'tenantId' = ${tenantId}\n", T("one organization's"), [ex]),
 ("mark: another organization's keep counts", P+"marks.ts", "WHERE key = ${KEY} AND value->>'tenantId' = ${tenantId} RETURNING key", "WHERE key = ${KEY} AND ${tenantId} <> '' RETURNING key", T("one organization's"), [ex]),
 ("mark: example sites that failed half way are not recorded", S+"templates/gallery.ts", "if (created.length) await markExamples", "if (created.length > 3) await markExamples", T("could not all be added"), [ex]),
 ("earlier: a page written over in the first minutes", P+"earlier.ts", " AND d.updated_at = d.created_at AND a.id IS NOT NULL AND d.created_at <= a.created_at", "", T("in the installation's first minutes"), [ex]),
 ("earlier: a page deleted and written again", P+"earlier.ts", " AND a.id IS NOT NULL AND d.created_at <= a.created_at", "", T("in the installation's first minutes"), [ex]),
 ("earlier: a source somebody saved, or described", P+"earlier.ts", "AND (s.revision = 0 OR (s.revision = 1 AND EXISTS (${translated(tx)})))", "", T("a description somebody gave|in the installation's first minutes"), [ex]),
 ("earlier: a question of theirs in a test set", P+"earlier.ts", " AND c.question = ANY(${site.evals.map((x) => x.question)}::text[])", "", T("in the installation's first minutes"), [ex]),
 ("earlier: a question more or less", P+"earlier.ts", "count(*) = ${site.evals.length} AND ", "", T("in the installation's first minutes"), [ex]),
 ("earlier: a question written again", P+"earlier.ts", "c.updated_at = e.updated_at AND ", "", T("in the installation's first minutes|leaves alone whatever"), [ex]),
 ("earlier: an assistant a person made with the first one's texts", P+"earlier.ts", "        AND EXISTS (SELECT 1 FROM assistant_versions v WHERE v.assistant_id = a.id AND v.version = 1 AND v.created_by IS NULL)\n", "", T("under the first setup's names"), [ex]),
 ("earlier: instructions given to the first assistant", P+"earlier.ts", " AND a.instructions = ''", "", T("under the first setup's names|leaves alone whatever"), [ex]),
 ("earlier: a site made later on the first assistant", P+"earlier.ts", "\n    AND ${made} BETWEEN v.created_at AND v.created_at + ${MOMENT}::interval)", ")", T("under the first setup's names"), [ex]),
 ("earlier: the provider's own organization is looked at", P+"earlier.ts", "FROM tenants WHERE kind = 'customer' ORDER BY", "FROM tenants ORDER BY", T("not in the provider"), [ex]),
 # what strangers use is theirs (review, M2)
 ("use: a second day is not seen in the counts", P+"marks.ts", "SELECT l.day FROM usage_ledger l WHERE l.tenant_id", "SELECT l.day FROM usage_ledger l WHERE false AND l.tenant_id", T("on a later day"), [ex]),
 ("use: a second day is not seen in the conversations", P+"marks.ts", "SELECT max(x.day) > min(x.day) FROM", "SELECT false FROM", T("on a later day"), [ex]),
 ("use: a conversation with a person is not seen", P+"marks.ts", "AND c.handoff_at IS NOT NULL) THEN true", "AND c.handoff_at IS NOT NULL) THEN false", T("goes to a person"), [ex]),
 ("use: a first day of tries is use", P+"marks.ts", "SELECT max(x.day) > min(x.day) FROM", "SELECT max(x.day) >= min(x.day) FROM", T("goes to a person"), [ex]),
 ("use: forgotten with the old conversations", S+"lib/retention.ts", "  await rememberUse(sql);\n", "", T("go with their time"), [ex]),
 ("use: the source it answers from stays an example", P+"marks.ts", "AND s.id = ANY(a.source_ids) AND ${inUse(sql)}) AS used", "AND s.id = ANY(a.source_ids) AND false) AS used", T("goes to a person"), [ex]),
 # the steps
 ("steps: every address (*) counts before it is used", P+"setup.ts", 'a === "*" ? w.used :', 'a === "*" ? true :', T("for every site counts"), [ex]),
 ("steps: every address (*) never counts", P+"setup.ts", 'a === "*" ? w.used :', 'a === "*" ? false :', T("for every site counts"), [ex]),
 ("steps: a channel that is off counts", P+"setup.ts", "w.paused_at IS NULL AND EXISTS (SELECT 1 FROM channel_connections", "EXISTS (SELECT 1 FROM channel_connections", T("for every site counts"), [ex]),
 ("steps: any model of the installation counts", P+"setup.ts", "(theirs.length ? theirs : assistants)", "assistants", T("a model counts"), [ex]),
 ("steps: somebody disabled counts for the account", P+"setup.ts", "AND NOT u.disabled AND u.role IN", "AND u.role IN", T("each step is done"), [ex]),
 ("steps: a webhook switched off tells somebody", P+"setup.ts", " AND h.enabled AND", " AND", T("each step is done"), [ex]),
 ("steps: an office address without mail tells somebody", P+"setup.ts", "${d.mail}::boolean", "(${d.mail}::boolean OR true)", T("each step is done"), [ex]),
 ("steps: nobody is needed is not said", P+"setup.ts", 'id === "team" && nobodyAsked && !answers', 'id === "team" && false', T("each step is done"), [ex]),
 ("steps: a limited person is sent to another's site", P+"setup.ts", "unlinked.find((w) => !o.sites || o.sites.includes(w.id))", "unlinked[0]", T("sent only to one of theirs"), [ex]),
 # the removal
 ("removal: a changed list is removed all the same", P+"setup.ts", "if (now.revision !== revision) throw", "if (0) throw", T("refuses, and removes nothing"), [ex]),
 ("removal: another conversation in the place of one", P+"setup.ts", "JSON.stringify([plan, held!.ids])", "JSON.stringify([plan])", T("refuses, and removes nothing"), [ex]),
 ("removal: a hand-over under way is not waited for", P+"setup.ts", "      await tx`SELECT 1 FROM conversations WHERE tenant_id = ${tenantId} AND widget_id = ANY(${ids}) ORDER BY id FOR UPDATE`;\n", "", T("being handed to a person"), [ex]),
 ("removal: a site deleted goes on answering", S+"http/routes/setup.ts", 'for (const x of removed) if (x.kind === "widget") widgets.invalidate(x.id);', "void widgets;", T("answers nobody"), [ex]),
 ("removal: a person's own site goes", P+"setup.ts", 'if (limited.has(x.id)) stay.set(x.id, { reason: "person" });', "if (false) stay.clear();", T("refuses, and removes nothing"), [ex]),
 ("removal: what it is tied to is another name", P+"setup.ts", "used(x.id, assistants.find((a) => a.source_ids.includes(x.id) && stays(a)))", "used(x.id, assistants.find((a) => stays(a) || a.source_ids.includes(x.id)))", T("refuses, and removes nothing"), [ex]),
 # the figures
 ("figures: a try counts", S+"insights/overview.ts", "const sites = without(of, examples);", "const sites = of;", T("Overview's figures"), [ex]),
 ("figures: a try counts for a limited person", S+"lib/siteFilter.ts", "sites.filter((id) => !out.has(id))", "sites", T("Overview's figures"), [ex]),
 ("figures: a failed example is to check", S+"insights/overview.ts", " AND status = 'failed' AND id <> ALL(${[...examples]}::text[])", " AND status = 'failed'", T("Overview's figures"), [ex]),
 # the languages
 ("language: the pages are English in every one", S+"cli/seed.ts", "demoDocs(opts.language)", 'demoDocs("en")', T("answers its own questions"), [ex]),
 ("language: the first run leaves the pages as they are", S+"lib/installation.ts", "        vectorDim = await seedPagesIn(tx, deps, tenantId, [...examples.ids], to, pages);\n", "", T("chosen on the first run"), [ex]),
 # the first screen
 ("first run: the server's language is proposed", A+"views/installationSettings.js", "? LANG : view.language;", "? view.language : view.language;", EX, ["test/consoleInstallation.test.ts"]),
 ("first run: a language the console has not is lost", A+"views/installationSettings.js", "firstRun && view.language in LANGS &&", "firstRun &&", EX, ["test/consoleInstallation.test.ts"]),
 ("first run: the first setup's name is proposed", A+"views/installationSettings.js", 'value: firstRun ? "" : view.organization', "value: view.organization", EX, ["test/consoleInstallation.test.ts"]),
 # the new console's card
 ("card: shown to who can do nothing", SC, '    enabled: can("config:write"),\n', "", CO, ct),
 ("card: comes back once visitors write", SC, "!!state && !state.inUse &&", "!!state &&", CO, ct),
 ("card: not read again in its tab", SC, '    refetchOnWindowFocus: "always",\n', "", CO, ct),
 ("card: every step is marked", SC, 's === next ? "warning" : "neutral"', '"warning"', CO, ct),
 ("card: a site's steps open the page that cannot do them", SC, "{ classic: w.classic }", "{}", CO, ct),
 ("card: the focus is lost after keeping", SC, "      title.current?.focus({ preventScroll: true });\n", "", CO, ct),
 ("card: the focus is lost after deleting", SC, "            gone.current = true;\n", "", CO, ct),
 ("card: what was done is not said", SC, 'if (all && !offer && !said) return null;', "if (all && !offer) return null;", CO, ct),
 ("question: what stays comes after the names", Q, "groups.some((g) => g.items.length > 1)", "false", CO, ct),
 # seen in a browser
 ("page: the first page is drawn in two times", OV, "[setup, capacity, readiness, mcp].some(first)", "[capacity, readiness, mcp].some(first)", FD("draws the first page once"), [fd]),
 ("page: the greeting says all is in order above the steps", OV, "        steps\n        ? null\n        : t(", "        false\n        ? null\n        : t(", FD("draws the first page once"), [fd]),
 ("page: the titles move when a step is done", SC, "after:content-[attr(data-other)]", "", FD("draws the first page once"), [fd]),
 ("page: no lasting place in Settings", A+"views/settings.js", "    ...(examples ? [examples] : []),\n", "", FD("can be deleted from Settings"), [fd]),
]
only=sys.argv[1:]
# The browser gets the classic console as the build bundles it (dist/admin): a file changed there is bundled again.
def bundle(f,run):
    if f.startswith("apps/console/") and "playwright" in run: subprocess.run(["pnpm","--filter","@m-ai-a/console","build"],check=True,capture_output=True)
    if f.startswith(A): subprocess.run(["node","scripts/bundleConsole.mjs"],cwd="apps/server",check=True,capture_output=True)
check=os.environ.get("CHECK")
bad=0
# A test that fails by itself would «kill» every mutant: those are left out.
red=set()
if not check:
    for run,tests in {(tuple(m[4]),tuple(m[5])) for m in M if not only or any(o in m[0] for o in only)}:
        r=subprocess.run(["pnpm",*run,*tests],capture_output=True,text=True,encoding="utf8",errors="replace")
        print("BASELINE","green" if r.returncode==0 else "RED: "+(r.stdout+r.stderr)[-3000:],*tests); sys.stdout.flush()
        if r.returncode: red.add((run,tests)); bad+=1
for name,f,a,b,run,tests in M:
    if only and not any(o in name for o in only): continue
    if (tuple(run),tuple(tests)) in red: print("LEFT OUT (its test is red)",name); continue
    s=open(f,encoding="utf8").read()
    n=s.count(a)
    if n!=1: print("NOT APPLIED",n,name); bad+=1; continue
    if check: continue
    open(f,"w",encoding="utf8",newline="\n").write(s.replace(a,b))
    try:
        bundle(f,run)
        r=subprocess.run(["pnpm",*run,*tests],capture_output=True,text=True,encoding="utf8",errors="replace")
        out=re.sub(r"\x1b\[[0-9;]*m","",r.stdout+r.stderr)
        fails=sorted(set(re.findall(r"^ *FAIL +(.*)$",out,re.M)))
        fails+=re.findall(r"^ +\d+\) (\[(?:desktop|preview)\].*)$",out,re.M)
        ran=re.search(r"Tests +(.*)",out) or re.search(r"^ +(\d+ failed)",out,re.M)
        why=re.findall(r"^(AssertionError.*|.*Error: .*)$",out,re.M)[:2]
        bad+=not (fails and ran)
        print(("KILLED  " if fails and ran else "SURVIVED"),name,"|",ran[1] if ran else "did not run: "+out[-600:])
        for x in fails[:4]: print("     ",x[-150:])
        for x in why: print("      >",x[:200])
        sys.stdout.flush()
    finally:
        open(f,"w",encoding="utf8",newline="\n").write(s)
        bundle(f,run)
sys.exit(1 if bad else 0)
