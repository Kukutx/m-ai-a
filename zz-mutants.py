# Each rule broken once on purpose; the test named must fail (it ran), or the mutant survived. Run from the repository's root.
import subprocess, re, sys, os
S="apps/server/src/"
EX=["--filter","@m-ai-a/server","exec","vitest","run"]
CO=["--filter","@m-ai-a/console","exec","vitest","run"]
ex="test/examples.test.ts"
PW=["exec","playwright","test","--project=desktop","--reporter=line"]
fd="e2e/first-day.spec.js"
A="apps/server/static/admin/"
M=[
 ("mark: a changed item stays an example", S+"examples/marks.ts", "return mark.at === x.at && (mark.docs ?? null) === x.docs;", "return (mark.docs ?? null) === x.docs;", EX, [ex]),
 ("mark: a page added to a source goes unseen", S+"examples/marks.ts", "return mark.at === x.at && (mark.docs ?? null) === x.docs;", "return mark.at === x.at;", EX, [ex]),
 ("mark: a widget's new secret goes unseen", S+"examples/marks.ts", "w.revision::text || ' ' || extract(epoch FROM w.updated_at)::text", "w.revision::text", EX, [ex]),
 ("mark: a suite's questions go unseen", S+"examples/marks.ts", "|| ' ' || extract(epoch FROM c.updated_at)::text", "|| ' '", EX, [ex]),
 ("mark: the first run's language makes them theirs", S+"examples/marks.ts", "if (before.ids.size) await markExamples(tx, tenantId, before.ids);", "", EX, [ex]),
 ("mark: refreshed documents are not followed", S+"templates/gallery.ts", "if (refreshed) await documentsRewritten(sql, tenantId, source.id);", "", EX, [ex]),
 ("mark: a source deleted makes the assistant theirs", S+"db/store.ts", "await versionFollowed(", "if (0) await versionFollowed(", EX, [ex]),
 ("earlier: recognised again at every start", S+"examples/marks.ts", "=> (await read(sql)) !== null;", "=> false && (await read(sql)) !== null;", EX, [ex]),
 ("earlier: a page written again later goes unseen", S+"examples/earlier.ts", "(d.updated_at <= s.created_at + ${SETUP}::interval OR", "(true OR", EX, [ex]),
 ("earlier: an access changed goes unseen", S+"examples/earlier.ts", " AND s.access = '{public}'", "", EX, [ex]),
 ("earlier: a question changed goes unseen", S+"examples/earlier.ts", "(c.updated_at > c.created_at OR", "(false OR", EX, [ex]),
 ("earlier: one made later under the same name", S+"examples/earlier.ts", "AND a.disclaimer IS NOT DISTINCT FROM ${seed.disclaimer} AND a.created_at <= t.created_at + ${SETUP}::interval", "AND a.disclaimer IS NOT DISTINCT FROM ${seed.disclaimer}", EX, [ex]),
 ("earlier: instructions given to the first assistant", S+"examples/earlier.ts", "AND v.config - ${TRANSLATED}::text[] = v1.config - ${TRANSLATED}::text[]", "", EX, [ex]),
 ("steps: the installation's pages count as knowledge", S+"examples/setup.ts", " AND s.id <> ALL(${[...examples.exampleDocuments]}::text[])", "", EX, [ex]),
 ("steps: the server's own address is a site", S+"examples/setup.ts", " && a !== own)", ")", EX, [ex]),
 ("steps: an example is an assistant of theirs", S+"examples/setup.ts", "SELECT handoff FROM assistants WHERE tenant_id = ${tenantId} AND id <> ALL(${example}::text[])", "SELECT handoff FROM assistants WHERE tenant_id = ${tenantId} AND id <> ALL(${[]}::text[])", EX, [ex]),
 ("steps: a try of an example deleted counts as a question", S+"examples/setup.ts", "(l.widget_id <> ALL(${[...examples.made]}::text[]) OR EXISTS (SELECT 1 FROM widgets w WHERE w.id = l.widget_id))", "(l.widget_id <> ALL(${[...examples.made]}::text[]) OR true)", EX, [ex]),
 ("steps: an invitation counts as an account", S+"examples/setup.ts", " AND u.last_login_at IS NOT NULL) AS account", ") AS account", EX, [ex]),
 ("steps: one site with a privacy notice is enough", S+"examples/setup.ts", "live.length > 0 && !unlinked.length", "live.length > 0 && unlinked.length < live.length", EX, [ex]),
 ("removal: a changed list is removed all the same", S+"examples/setup.ts", "if (now.revision !== revision) throw", "if (0) throw", EX, [ex]),
 ("removal: another conversation in the place of one", S+"examples/setup.ts", "JSON.stringify([plan, held!.ids])", "JSON.stringify([plan])", EX, [ex]),
 ("removal: a save under way is not waited for", S+"examples/setup.ts", "await tx`SELECT 1 FROM widgets WHERE tenant_id = ${tenantId} AND id = ANY(${ids}) ORDER BY id FOR UPDATE`;", "", EX, [ex]),
 ("removal: a person's own site goes", S+"examples/setup.ts", 'if (limited.has(x.id)) stay.set(x.id, "person");', "if (false) stay.clear();", EX, [ex]),
 ("removal: a confirmed one goes", S+"examples/setup.ts", 'else if (signed.has(x.id)) stay.set(x.id, "confirmed");', "", EX, [ex]),
 ("removal: a source somebody's assistant reads goes", S+"examples/setup.ts", 'for (const x of of("source")) if (assistants.some((a) => a.source_ids.includes(x.id) && stays(a.id))) stay.set(x.id, "used");', "", EX, [ex]),
 ("removal: offered to whoever is no owner", S+"http/routes/setup.ts", "mayRemove:", "mayRemove: true ||", EX, [ex]),
 ("setup: the example sites added by themselves", S+"cli/seedSetup.ts", "demoGallery: galleryFlag === true,", "demoGallery: galleryFlag !== false,", EX, [ex,"test/cli.test.ts"]),
 ("readiness: an example is not marked", S+"http/routes/readiness.ts", "withMark(", "((_a: unknown, _b: unknown, r: any) => r)(", EX, [ex]),
 ("provider: an example is a site of theirs", S+"platform/health.ts", " AND w.id <> ALL(${examples}::text[])", "", EX, [ex]),
 ("alerts: an example takes requests nobody hears", S+"inbox/alertsState.ts", " AND w.id <> ALL(${[...examples.ids]}::text[])", "", EX, [ex]),
 ("storage: the installation's pages count", S+"insights/capacity.ts", "(SELECT count(*)::int FROM knowledge_sources WHERE tenant_id = ${tenantId} AND id <> ALL(${examples}::text[])) AS sources", "(SELECT count(*)::int FROM knowledge_sources WHERE tenant_id = ${tenantId}) AS sources", EX, [ex]),
 ("overview: a paused example is said", S+"insights/overview.ts", "paused_at IS NOT NULL AND id <> ALL(${examples}::text[])", "paused_at IS NOT NULL", EX, [ex]),
 ("sector: the trial assistant counts as the first", S+"lib/sector.ts", " AND id <> ALL(${[...examples.ids]}::text[])", "", EX, [ex]),
 ("card: a refused deletion closes as done", "apps/console/src/pages/overview/RemoveExamplesDialog.tsx", 'if (!(err instanceof ApiError) || err.reason !== "changed") return setError(err);', "return finish();", CO, ["test/setup-card.test.tsx"]),
 ("card: the list shown before is sent again", "apps/console/src/pages/overview/RemoveExamplesDialog.tsx", "setShown(now);", "", CO, ["test/setup-card.test.tsx"]),
 ("card: Quick setup offered to whoever may not", "apps/console/src/pages/overview/SetupCard.tsx", '&& can("config:write")', "", CO, ["test/setup-card.test.tsx"]),
 ("card: a kept example is offered again", "apps/console/src/pages/overview/SetupCard.tsx", "setup.data.examples?.offered ?", "setup.data.examples ?", CO, ["test/setup-card.test.tsx"]),
 ("site: what its check has open is not said", S+"examples/setup.ts", '...(id === "website" && unready ?', '...(id === "account" && unready ?', EX, [ex]),
 ("site: what is only advised counts among what is left", S+"examples/setup.ts", "left: unready.open.blocking", "left: unready.open.blocking + unready.open.advice", EX, [ex]),
 ("roles: whoever changes the configuration keeps the examples", S+"http/routes/setup.ts", 'owner: "widgets.delete", response: { status: 204 }', 'response: { status: 204 }', EX, ["test/roles.test.ts"]),
 ("roles: whoever changes the configuration removes the examples", S+"http/routes/setup.ts", 'owner: "widgets.delete", query: RemoveExamplesQuery', 'query: RemoveExamplesQuery', EX, ["test/roles.test.ts"]),
 ("site: a ready one has something left", S+"examples/setup.ts", "find((r) => r && !r.ready)", "find((r) => r)", EX, [ex]),
 ("page: Quick setup says ready whatever is open", A+"views/quickstart.js", "check.ready ?", "check ?", PW, [fd]),
 ("page: the site's step leaves out what is open", A+"views/setup.js", "step.left ? sentences(", "step.none ? sentences(", PW, [fd]),
 ("card: the site's step leaves out what is open", "apps/console/src/pages/overview/SetupCard.tsx", "(s.left ? sentences(", "(s.left === -1 ? sentences(", CO, ["test/setup-card.test.tsx"]),
 ("page: a long confirmation opens at its end", A+"admin.css", ".confirm>.row.end{position:sticky;", ".confirm>.row.end{", PW, [fd]),
 ("page: a list is read under the buttons", A+"admin.css", "position:sticky;bottom:calc(-1*var(--dlg-pad-b));", "position:sticky;bottom:0;", PW, [fd]),
 ("cookie: the buttons' row is wider than the question", A+"admin.css", ".confirm{margin-inline:calc(-1*var(--dlg-pad-x));padding-inline:var(--dlg-pad-x)}\n", "", ["exec","playwright","test","--project=preview","--reporter=line","-g","closing the recovery codes"], ["e2e/console-cookie.spec.js"]),
 ("page: eight explanations on a phone", A+"look.css", ".steps>li:not(.done)~li:not(.done)>div{display:none}", ".steps>li.none>div{display:none}", PW, [fd]),
 ("page: the steps in one column on a laptop", A+"look.css", ".steps{grid-template-columns:repeat(2,minmax(0,1fr))}", ".steps{grid-template-columns:minmax(0,1fr)}", PW, [fd]),
]
Q="apps/console/src/pages/overview/RemoveExamplesDialog.tsx"
QT=[*PW,"-g","the example sites added later"]
M+=[
 ("question: it opens on a button of its pinned row", Q, '        opensOn="title"\n', '        onOpenAutoFocus={(e) => {\n          e.preventDefault();\n          document.querySelector<HTMLElement>("[data-slot=dialog-footer] button")?.focus();\n        }}\n', QT, [fd]),
 ("question: the focus is lost when the list changed", Q, "        title.current?.focus({ preventScroll: true });\n", "", QT, [fd]),
 ("question: another list is read from where the last one was", Q, 'ref={intoView} role="status"', 'role="status"', QT, [fd]),
 ("question: only the first change is read from the beginning", Q, "<p key={shown.revision} ", "<p ", CO, ["test/setup-card.test.tsx"]),
]
only=sys.argv[1:]
# The browser gets the classic console as the build bundles it (dist/admin): a file changed there is bundled again.
def bundle(f,run):
    if f.startswith("apps/console/") and "playwright" in run: subprocess.run(["pnpm","--filter","@m-ai-a/console","build"],check=True,capture_output=True)
    if f.startswith(A): subprocess.run(["node","scripts/bundleConsole.mjs"],cwd="apps/server",check=True,capture_output=True)
check=os.environ.get("CHECK")
bad=0
# A test that fails by itself would «kill» every mutant.
if not check:
    for run,tests in {(tuple(m[4]),tuple(m[5])) for m in M if not only or any(o in m[0] for o in only)}:
        r=subprocess.run(["pnpm",*run,*tests],capture_output=True,text=True,encoding="utf8",errors="replace")
        print("BASELINE","green" if r.returncode==0 else "RED: "+(r.stdout+r.stderr)[-3000:],*tests); sys.stdout.flush()
        if r.returncode: sys.exit(2)
for name,f,a,b,run,tests in M:
    if only and not any(o in name for o in only): continue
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
