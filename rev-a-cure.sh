#!/bin/bash
# Tries a cure of examples/earlier.ts: the branch's own tests and probes 1, 2 and 5 again.
python3 - <<'P'
p='apps/server/src/examples/earlier.ts'; s=open(p).read()
a="d.updated_at <= s.created_at + ${SETUP}::interval OR"; assert s.count(a)==1
s=s.replace(a,"(d.updated_at = d.created_at AND d.created_at <= s.created_at + ${SETUP}::interval) OR")
a="AND s.description IS NULL AND s.access = '{public}'"; assert s.count(a)==1
s=s.replace(a,a+" AND s.revision <= 1\n    ${site.first ? tx`AND s.created_at <= (SELECT created_at FROM tenants WHERE id = ${tenantId}) + ${SETUP}::interval` : tx``}")
s=s.replace("interface Site {","interface Site {\n  first?: boolean;"); s=s.replace("source: seedNames.source, docs: DEMO_DOCS","source: seedNames.source, docs: DEMO_DOCS, first: true")
a="c.updated_at > c.created_at OR"; assert s.count(a)==1
s=s.replace(a,"c.updated_at > c.created_at OR c.question <> ALL(${site.evals.map((x) => x.question)}::text[]) OR")
a="AND (a.version = 1 OR"; assert s.count(a)==1
s=s.replace(a,"AND a.instructions = '' AND EXISTS (SELECT 1 FROM assistant_versions f WHERE f.assistant_id = a.id AND f.version = 1 AND f.created_by IS NULL) AND (a.version = 1 OR")
open(p,'w').write(s)
P
git diff --stat; cd apps/server
npx vitest run test/examples.test.ts 2>&1 | grep -E "Tests|FAIL|Error" | cut -c1-260
npx vitest run test/revA.test.ts -t "text rewritten|a question added soon|makes under the same names" 2>&1 | grep -E "REVA|Tests|FAIL|Error" | cut -c1-600
cd ../..; git checkout -q apps/server/src/examples/earlier.ts
