# Each rule broken once on purpose; the test named must fail (it ran), or the mutant survived. Run from the repository's root.
import subprocess, re, sys, os
S="apps/server/src/"
EX=["--filter","@m-ai-a/server","exec","vitest","run"]
CO=["--filter","@m-ai-a/console","exec","vitest","run"]
ex="test/examples.test.ts"
PW=["exec","playwright","test","--project=desktop","--reporter=line"]
PV=["exec","playwright","test","--project=preview","--reporter=line"]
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
 ("mark: a page left out of the answers goes unseen", P+"marks.ts", "EXISTS (SELECT 1 FROM left_out_pages p WHERE p.source_id = s.id) OR ", "", T("whoever changes an example|when anything of the list changed"), [ex]),
 ("mark: a page used again is the installation's once more", P+"marks.ts", " OR EXISTS (SELECT 1 FROM used_again_pages p WHERE p.source_id = s.id)", "", T("whoever changes an example"), [ex]),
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
 ("use: a second day is not seen in the counts", P+"marks.ts", "AND l.runs > 0\n  UNION ALL", "AND l.runs < 0\n  UNION ALL", T("on a later day"), [ex]),
 ("use: a second day is not seen in the conversations", P+"marks.ts", "SELECT max(x.day) > min(x.day) FROM", "SELECT false FROM", T("on a later day"), [ex]),
 ("use: a conversation with a person is not seen", P+"marks.ts", "AND c.handoff_at IS NOT NULL) THEN true", "AND c.handoff_at IS NOT NULL) THEN false", T("goes to a person"), [ex]),
 ("use: a first day of tries is use", P+"marks.ts", "SELECT max(x.day) > min(x.day) FROM", "SELECT max(x.day) >= min(x.day) FROM", T("goes to a person"), [ex]),
 ("use: not written down before the clean-up", S+"lib/retention.ts", "  await noteUse(sql);\n", "", T("go with their time|is deleted before the next one"), [ex]),
 ("use: a closed hand-over is none", P+"marks.ts", "AND c.handoff_at IS NOT NULL) THEN true", "AND c.handoff_at IS NOT NULL AND c.handoff_resolved_at IS NULL) THEN true", T("goes to a person"), [ex]),
 ("use: a first day is not written down", P+"marks.ts", "!x.used && x.day && !stored.used[x.id]", "false", T("is deleted before the next one"), [ex]),
 ("use: the day written down is not compared", P+"marks.ts", "(${daysOfUse(sql)} UNION ALL ${noted(sql)}) x), false)", "(${daysOfUse(sql)}) x), false)", T("is deleted before the next one"), [ex]),
 ("use: what is written down for good is not read where the assistant and source are", P+"marks.ts", "WHEN (${noted(sql)}) = 'true' THEN true\n", "WHEN (${noted(sql)}) = 'never' THEN true\n", T("two servers that write it down"), [ex]),
 ("use: a request for a person is not written down", S+"runs/handoff.ts", "if (typeof state === \"object\" && state?.notify) await noteUse(", "if (false) await noteUse(", T("whoever deletes that conversation"), [ex]),
 ("use: a take-over is not written down", S+"http/routes/inbox.ts", "    await noteUse(sql, row.widget_id)", "    if (false) await noteUse(sql, row.widget_id)", T("whoever deletes that conversation"), [ex]),
 ("use: a day takes the place of what another server wrote", P+"marks.ts", "${sql.json(days as never)}::jsonb || CASE jsonb_typeof(value->'used') WHEN 'object' THEN value->'used' ELSE '{}'::jsonb END ||", "CASE jsonb_typeof(value->'used') WHEN 'object' THEN value->'used' ELSE '{}'::jsonb END || ${sql.json(days as never)}::jsonb ||", T("two servers"), [ex]),
 ("earlier: a later day than its making is no use", P+"earlier.ts", "OR EXISTS (SELECT 1 FROM (${daysOfUse(tx)}) x WHERE x.day >", "OR EXISTS (SELECT 1 FROM (${daysOfUse(tx)}) x WHERE false AND x.day >", T("what strangers may have used"), [ex]),
 ("earlier: older than the days kept is no reason", P+"earlier.ts", "AND coalesce(t.retention_days, ${defaultDays}) > 0 AND w.created_at", "AND false AND w.created_at", T("what strangers may have used"), [ex]),
 ("earlier: the organization's own days are not read", P+"earlier.ts", "coalesce(t.retention_days, ${defaultDays}) > 0 AND w.created_at < now() - make_interval(days => coalesce(t.retention_days, ${defaultDays})))", "${defaultDays}::int > 0 AND w.created_at < now() - make_interval(days => ${defaultDays}::int))", T("what strangers may have used"), [ex]),
 ("earlier: an example site is somebody's for its age alone", P+"earlier.ts", "NOT w.id = ANY(${sites}::text[]) AND ", "", T("what strangers may have used"), [ex]),
 ("earlier: a widget of theirs on a site's assistant is a site", P+"earlier.ts", "NOT w.id = ANY(${sites}::text[]) AND ", "NOT EXISTS (SELECT 1 FROM assistant_versions v WHERE v.assistant_id = a.id AND v.version = 1 AND v.created_by = ${GALLERY_ACTOR}) AND ", T("what strangers may have used"), [ex]),
 ("use: the first day is not asked for", P+"marks.ts", "open, { day: true })", "open)", T("is deleted before the next one"), [ex]),
 ("earlier: what answers there is marked", P+"earlier.ts", "SELECT ARRAY[w.id, a.id] || a.source_ids AS ids", "SELECT ARRAY[w.id] AS ids", T("what strangers may have used"), [ex]),
 ("earlier: the questions of an earlier version are not known", S+"lib/installation.ts", "[seed.suggestions, ...earlierSeedSuggestions]", "[seed.suggestions]", T("as an earlier version worded them"), [ex]),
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
 ("steps: that they ended is not written down", P+"setup.ts", "if (used && !facts!.ended)", "if (false)", T("do not come back"), [ex]),
 ("steps: that they ended is not read", P+"setup.ts", "inUse: used || facts!.ended,", "inUse: used,", T("do not come back"), [ex]),
 ("steps: another organization's end is everybody's", P+"setup.ts", "WHERE key = ${ENDED} AND value ? ${tenantId}) AS ended", "WHERE key = ${ENDED} AND ${tenantId} <> '') AS ended", T("do not come back"), [ex]),
 ("steps: a deleted organization's end is kept", S+"platform/tenants.ts", "forgetSteps(tx, ", "((..._: unknown[]) => {})(tx, ", T("do not come back"), [ex]),
 # the removal
 ("removal: a changed list is removed all the same", P+"setup.ts", "if (now.revision !== revision) throw", "if (0) throw", T("refuses, and removes nothing"), [ex]),
 ("removal: another conversation in the place of one", P+"setup.ts", "JSON.stringify([plan, held!.ids])", "JSON.stringify([plan])", T("refuses, and removes nothing"), [ex]),
 ("removal: a hand-over under way is not waited for", P+"setup.ts", "      await tx`SELECT 1 FROM conversations WHERE tenant_id = ${tenantId} AND widget_id = ANY(${ids}) ORDER BY id FOR UPDATE`;\n", "", T("being handed to a person"), [ex]),
 ("removal: a site deleted goes on answering", S+"http/routes/setup.ts", 'for (const x of removed) if (x.kind === "widget") widgets.invalidate(x.id);', "void widgets;", T("answers nobody"), [ex]),
 ("removal: a person's own site goes", P+"setup.ts", 'if (limited.has(x.id)) stay.set(x.id, { reason: "person" });', "if (false) stay.clear();", T("refuses, and removes nothing"), [ex]),
 ("removal: what it is tied to is another name", P+"setup.ts", "used(x.id, assistants.find((a) => a.source_ids.includes(x.id) && stays(a)))", "used(x.id, assistants.find((a) => stays(a) || a.source_ids.includes(x.id)))", T("refuses, and removes nothing"), [ex]),
 # the figures
 ("figures: a try counts", S+"insights/overview.ts", "const sites = without(of, examples);", "const sites = of;", T("Overview's figures"), [ex]),
 ("steps: who writes on a channel only does not end them", P+"setup.ts", "const used = [...sites, ...channels].some(", "const used = sites.some(", T("a widget for every site counts"), [ex]),
 ("figures: a try counts for a limited person", S+"lib/siteFilter.ts", "sites.filter((id) => !out.has(id))", "sites", T("Overview's figures"), [ex]),
 ("figures: a failed example is to check", S+"insights/overview.ts", " AND status = 'failed' AND id <> ALL(${[...examples]}::text[])", " AND status = 'failed'", T("Overview's figures"), [ex]),
 # the languages
 ("language: the pages are English in every one", S+"cli/seed.ts", "demoDocs(opts.language)", 'demoDocs("en")', T("answers its own questions"), [ex]),
 ("language: the first run leaves the pages as they are", S+"lib/installation.ts", "        vectorDim = await seedPagesIn(tx, deps, tenantId, [...examples.ids], to, pages);\n", "", T("chosen on the first run"), [ex]),
 ("language: the second question in the words of before", S+"i18n/languages/it.ts", "suggestions: [\"Come si inserisce l'assistente in un sito?\", \"Come fa l'assistente a riconoscere gli utenti autenticati sul sito?\"", "suggestions: [\"Come si inserisce l'assistente in un sito?\", \"Come funzionano gli utenti autenticati?\"", T("answers its own questions"), [ex]),
 ("language: the first screen waits as long as an embedding model takes", S+"lib/installation.ts", "model.embed(texts, late)", "model.embed(texts)", T("without waiting on the first screen"), [ex]),
 # the first screen
 ("first run: the server's language is proposed", A+"views/installationSettings.js", "? LANG : view.language;", "? view.language : view.language;", EX, ["test/consoleInstallation.test.ts"]),
 ("first run: a language the console has not is lost", A+"views/installationSettings.js", "firstRun && view.language in LANGS &&", "firstRun &&", EX, ["test/consoleInstallation.test.ts"]),
 ("first run: the first setup's name is proposed", A+"views/installationSettings.js", 'value: firstRun ? "" : view.organization', "value: view.organization", EX, ["test/consoleInstallation.test.ts"]),
 # the new console's card
 ("card: shown to who can do nothing", SC, 'enabled: can("config:write") && !support', "enabled: !support", CO, ct),
 ("card: asked under the provider's support access", SC, 'enabled: can("config:write") && !support', 'enabled: can("config:write")', CO, ct),
 ("card: comes back once visitors write", SC, "!!state && !state.inUse &&", "!!state &&", CO, ct),
 ("card: not read again in its tab", SC, '    refetchOnWindowFocus: "always",\n', "", CO, ct),
 ("card: every step is marked", SC, 's === next ? "warning" : "neutral"', '"warning"', CO, ct),
 ("card: a site's steps open the page that cannot do them", SC, "{ classic: w.classic }", "{}", CO, ct),
 ("card: the focus is lost after keeping", SC, "      title.current?.focus({ preventScroll: true });\n", "", CO, ct),
 ("card: the focus is lost after deleting", SC, "            gone.current = true;\n", "", CO, ct),
 ("card: what was done is said once the server is read again", SC, "    queryClient.setQueryData<SetupState>(key(\"setup\"), (s) => s && { ...s, examples: now });\n", "", CO, ct),
 ("card: what was done is said beside the examples", SC, "<Said text={offer ? \"\" : said} />", "<Said text={said} />", CO, ct),
 ("card: a refusal goes at the next press", SC, "onClick={() => keep.mutate()}", "onClick={() => { setRefused(null); keep.mutate(); }}", CO, ct),
 ("question: a refusal goes at the next press", Q, "    setSending(true);\n", "    setSending(true);\n    setError(null);\n", CO, ct),
 ("card: a phone has no circle", SC, "shrink-0 items-center sm:hidden", "shrink-0 items-center hidden", CO, ct),
 ("card: a phone shows the state's words too", SC, " max-sm:sr-only", "", CO, ct),
 ("account: said before visitors write", SC, "!!state?.inUse && state.steps", "!!state && state.steps", CO, ct),
 ("account: said to who cannot create one", "apps/console/src/pages/overview/figures.ts", "if (noAccount && can(\"security:manage\"))", "if (noAccount)", CO, ["test/overview.test.ts"]),
 ("folded card: what its view says of it is not said", A+"lib/foldCards.js", "if (own) return", "if (false) return", EX, ["test/consoleFoldCards.test.ts"]),
 ("folded card: what its view says comes before what is wrong", A+"lib/foldCards.js", "  for (const [i, kind] of TROUBLE.entries()) {", "  const first = card.querySelector(\"[data-state-line]\")?.dataset.stateLine;\n  if (first) return { tone: \"named\", parts: [first] };\n  for (const [i, kind] of TROUBLE.entries()) {", EX, ["test/consoleFoldCards.test.ts"]),
 ("card: what was done is not said", SC, 'if (all && !offer && !said) return null;', "if (all && !offer) return null;", CO, ct),
 ("account: not said in the new console", OV, "noAccount: accountLeft(setup), ", "", FD("both consoles say that nobody"), [fd]),
 ("account: not said in the classic console", A+"views/overview.js", "noAccount: accountLeft(setup) }", "noAccount: false }", FD("both consoles say that nobody"), [fd]),
 ("account: said in the classic console to who cannot create one", A+"views/setup.js", "allowed(\"security:manage\") && !!state?.inUse", "!!state?.inUse", FD("both consoles say that nobody"), [fd]),
 # Each of these two is held by two lines, one enough alone: both are broken together (`f` is then the list of what to break).
 ("page: what was done is said beside the examples, until the server is read again", [(SC,"    queryClient.setQueryData<SetupState>(key(\"setup\"), (s) => s && { ...s, examples: now });\n",""),(SC,"<Said text={offer ? \"\" : said} />","<Said text={said} />")], None, None, FD("the page moves once, 1526"), [fd]),
 ("page: in Settings too it is said beside the examples, until the server is read again", [(SC,"    queryClient.setQueryData<SetupState>(key(\"setup\"), (s) => s && { ...s, examples: now });\n",""),("apps/console/src/pages/settings/SettingsPage.tsx","<Said text={examples ? \"\" : said} />","<Said text={said} />")], None, None, FD("the page moves once, 1526"), [fd]),
 ("page: a long word of the hint makes the steps wider than a phone", SC, "text-sm wrap-anywhere text-muted-foreground", "text-sm break-words text-muted-foreground", [*PV,"-g","a greeting with a long name"], ["e2e/console-next-second-look.spec.js"]),
 ("page: the steps' titles are too near for a finger", "apps/console/src/app.css", "row-gap: calc(var(--target-touch) - 1lh);", "row-gap: 0.75rem;", [*PV,"-g","text at 100 %"], ["e2e/console-next-touch.spec.js"]),
 ("page: a phone's steps are longer than the classic ones", SC, "setup-steps grid gap-y-3", "setup-steps grid gap-y-16", FD("is no longer in the new console"), [fd]),
 ("page: not deleted, the classic page is drawn again", A+"views/setup.js", "return changed ? route() : undefined;", "return route();", FD("can be deleted from Settings"), [fd]),
 ("page: the third question of the trial page is under the open chat", "apps/server/static/demo.html", ";max-width:640px}\n  .ask button", "}\n  .ask button", FD("counts nothing as done|answers what its page offers"), [fd]),
 ("language: the first English question in the words of before", S+"i18n/languages/en.ts", "suggestions: [\"How do I add the assistant to my website with one script tag?\"", "suggestions: [\"How do I embed the assistant?\"", T("answers its own questions"), [ex]),
 ("page: once deleted from the classic Settings, the page is drawn again", A+"views/setup.js", "  await onDeleted();\n", "  await goneFromHere();\n", FD("can be deleted from Settings"), [fd]),
 ("page: the folded card of the examples says nothing", A+"views/setup.js", "\"data-state-line\": countsOf(examples.remove), ", "", FD("can be deleted from Settings"), [fd]),
 ("page: the trial page has a site's name", "apps/server/static/demo.js", "brand: \"Pagina di prova\"", "brand: \"Sito di esempio\"", FD("counts nothing as done|answers what its page offers"), [fd]),
 ("question: what stays comes after the names", Q, "groups.some((g) => g.items.length > 1)", "false", CO, ct),
 # seen in a browser
 ("page: the first page is drawn in two times", OV, "overview.isPending || setup.waiting || listing", "overview.isPending || listing", FD("draws the first page once"), [fd]),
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
    breaks=f if isinstance(f,list) else [(f,a,b)]
    was={}
    for g,x,_ in breaks:
        was.setdefault(g,open(g,encoding="utf8").read())
        if was[g].count(x)!=1: print("NOT APPLIED",was[g].count(x),name); bad+=1; break
    else:
        x=None
    if x is not None or check: continue
    now=dict(was)
    for g,x,y in breaks: now[g]=now[g].replace(x,y)
    for g in now: open(g,"w",encoding="utf8",newline="\n").write(now[g])
    try:
        bundle(breaks[0][0],run)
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
        for g in was: open(g,"w",encoding="utf8",newline="\n").write(was[g])
        bundle(breaks[0][0],run)
sys.exit(1 if bad else 0)
