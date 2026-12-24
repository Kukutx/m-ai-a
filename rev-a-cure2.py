import sys
p='apps/server/src/examples/marks.ts'; s=open(p,encoding='utf8').read()
def r(a,b):
    global s
    assert s.count(a)==1,(s.count(a),a); s=s.replace(a,b)
r("const stateSql = (sql: Tx, tenantId: string, ids: string[]) =>","const stateSql = (sql: Tx, tenantId: string, ids: string[], withDay = false) =>")
r("(SELECT min(x.day) FROM (${daysOfUse(sql)}) x)\n","${withDay ? sql`(SELECT min(x.day) FROM (${daysOfUse(sql)}) x)` : sql`NULL::text`}\n")
r("const now = await stateSql(sql, stored.tenantId, open);","const now = await stateSql(sql, stored.tenantId, open, true);")
open(p,'w',encoding='utf8',newline='\n').write(s)
p='apps/server/src/examples/earlier.ts'; s=open(p,encoding='utf8').read()
r("OR (coalesce(t.retention_days, ${defaultDays}) > 0 AND","OR (NOT EXISTS (SELECT 1 FROM assistant_versions v WHERE v.assistant_id = a.id AND v.version = 1 AND v.created_by = ${GALLERY_ACTOR}) AND coalesce(t.retention_days, ${defaultDays}) > 0 AND")
open(p,'w',encoding='utf8',newline='\n').write(s)
