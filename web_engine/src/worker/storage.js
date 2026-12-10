const stmt = (d, s, ...a) => a.length ? d.prepare(s).bind(...a) : d.prepare(s),
  first = (d, s, ...a) => stmt(d, s, ...a).first(),
  all = async (d, s, ...a) => (await stmt(d, s, ...a).all()).results,
  run = (d, s, ...a) => stmt(d, s, ...a).run();
const schema = ['CREATE TABLE IF NOT EXISTS rd10_budget(day TEXT NOT NULL,kind TEXT NOT NULL,n INTEGER NOT NULL,PRIMARY KEY(day,kind))', 'CREATE TABLE IF NOT EXISTS rd9_projects(id TEXT PRIMARY KEY,name TEXT NOT NULL,created REAL NOT NULL)', 'CREATE TABLE IF NOT EXISTS rd9_assets(id TEXT PRIMARY KEY,project TEXT NOT NULL REFERENCES rd9_projects(id),name TEXT NOT NULL,mime TEXT NOT NULL,size INTEGER NOT NULL,sha256 TEXT NOT NULL,created REAL NOT NULL,deleted INTEGER NOT NULL DEFAULT 0)', 'CREATE INDEX IF NOT EXISTS rd9_assets_project ON rd9_assets(project,deleted,created)', 'CREATE TABLE IF NOT EXISTS rd9_reports(id TEXT PRIMARY KEY,project TEXT NOT NULL REFERENCES rd9_projects(id),created REAL NOT NULL,objective TEXT NOT NULL,state TEXT NOT NULL,size INTEGER NOT NULL,sha256 TEXT NOT NULL)', 'CREATE INDEX IF NOT EXISTS rd9_reports_project ON rd9_reports(project,created)', 'CREATE TABLE IF NOT EXISTS rd9_chunks(kind TEXT NOT NULL,item TEXT NOT NULL,seq INTEGER NOT NULL,data BLOB NOT NULL,PRIMARY KEY(kind,item,seq))', `CREATE TRIGGER IF NOT EXISTS rd102_asset_quota BEFORE INSERT ON rd9_assets WHEN NEW.size+(SELECT COALESCE(SUM(size),0) FROM rd9_assets)+(SELECT COALESCE(SUM(size),0) FROM rd9_reports)>${QUOTA} BEGIN SELECT RAISE(ABORT,'RD9_QUOTA'); END`, `CREATE TRIGGER IF NOT EXISTS rd102_report_quota BEFORE INSERT ON rd9_reports WHEN NEW.size+(SELECT COALESCE(SUM(size),0) FROM rd9_assets)+(SELECT COALESCE(SUM(size),0) FROM rd9_reports WHERE id<>NEW.id)>${QUOTA} BEGIN SELECT RAISE(ABORT,'RD9_QUOTA'); END`, `CREATE TRIGGER IF NOT EXISTS rd102_report_update_quota BEFORE UPDATE OF size ON rd9_reports WHEN NEW.size+(SELECT COALESCE(SUM(size),0) FROM rd9_assets)+(SELECT COALESCE(SUM(size),0) FROM rd9_reports WHERE id<>NEW.id)>${QUOTA} BEGIN SELECT RAISE(ABORT,'RD9_QUOTA'); END`, 'CREATE TRIGGER IF NOT EXISTS rd9_project_cap BEFORE INSERT ON rd9_projects WHEN (SELECT COUNT(*) FROM rd9_projects)>=100 BEGIN SELECT RAISE(ABORT,\'RD9_QUOTA\'); END', 'CREATE TRIGGER IF NOT EXISTS rd9_asset_cap BEFORE INSERT ON rd9_assets WHEN (SELECT COUNT(*) FROM rd9_assets)>=500 BEGIN SELECT RAISE(ABORT,\'RD9_QUOTA\'); END', 'CREATE TRIGGER IF NOT EXISTS rd9_report_project_guard BEFORE UPDATE OF project ON rd9_reports WHEN OLD.project<>NEW.project BEGIN SELECT RAISE(ABORT,\'RD9_PROJECT_CONFLICT\'); END', 'CREATE TRIGGER IF NOT EXISTS rd9_report_cap BEFORE INSERT ON rd9_reports WHEN (SELECT COUNT(*) FROM rd9_reports WHERE id<>NEW.id)>=300 BEGIN SELECT RAISE(ABORT,\'RD9_QUOTA\'); END'];
const oldQuotas = ['rd9_asset_quota', 'rd9_report_quota', 'rd9_report_update_quota'];
async function upgradeQuota(d) {
  await d.batch([...schema.filter(s => s.includes('CREATE TRIGGER IF NOT EXISTS rd102_')).map(s => stmt(d, s)), ...oldQuotas.map(n => stmt(d, 'DROP TRIGGER IF EXISTS ' + n))]);
}
async function init(d) {
  await d.batch(schema.map(s => stmt(d, s)));
  await upgradeQuota(d);
}
async function project(d, p) {
  if (!(await first(d, 'SELECT id FROM rd9_projects WHERE id=?', p))) fail(404, 'Project not found.');
}
function parts(d, kind, item, bytes) {
  const out = [];
  for (let i = 0; i < bytes.length; i += CHUNK) out.push(stmt(d, 'INSERT INTO rd9_chunks(kind,item,seq,data) VALUES(?,?,?,?)', kind, item, i / CHUNK, bytes.slice(i, i + CHUNK).buffer));
  return out;
}
async function getBytes(d, kind, meta) {
  const rows = await all(d, 'SELECT seq,data FROM rd9_chunks WHERE kind=? AND item=? ORDER BY seq', kind, meta.id);
  const bytes = new Uint8Array(meta.size);
  let off = 0;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i],
      b = new Uint8Array(row.data);
    if (row.seq !== i || b.length !== Math.min(CHUNK, meta.size - off)) fail(500, 'Stored chunks incomplete.');
    bytes.set(b, off);
    off += b.length;
  }
  if (off !== meta.size || (await digest(bytes)) !== meta.sha256) fail(500, 'Stored original integrity check failed.');
  return bytes;
}
const validName = s => typeof s === 'string' && s.trim() && s.length <= 200 && !/[\x00-\x1f]/.test(s);
