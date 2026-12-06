import type Database from "better-sqlite3";

const formatConstraint = "CHECK(format IN ('txt','epub','azw3','mobi','fb2'))";

export function expandPublicationFormats(db: Database.Database) {
  // Rebuilding these tables with foreign keys disabled preserves dependent rows.
  // Triggers and explicit indexes belong to the old table and must be recreated.
  for (const table of ["books", "file_inventory"]) {
    const definition = db.prepare("SELECT sql FROM sqlite_schema WHERE type='table' AND name=?")
      .pluck().get(table) as string;
    const widened = definition.replace(/CHECK\(format\s*(?:=\s*'txt'|IN\s*\('txt',\s*'epub'\))\)/i, formatConstraint);
    if (widened === definition) throw new Error(`Unexpected format constraint on ${table}`);
    const rebuilt = `${table}_v22`;
    const create = widened.replace(/^CREATE TABLE "?\w+"?/i, `CREATE TABLE ${rebuilt}`);
    const dependents = db.prepare(`SELECT sql FROM sqlite_schema
      WHERE tbl_name=? AND type IN ('index','trigger') AND sql IS NOT NULL ORDER BY type,name`)
      .pluck().all(table) as string[];
    db.exec(create);
    db.exec(`INSERT INTO ${rebuilt} SELECT * FROM ${table}`);
    db.exec(`DROP TABLE ${table}`);
    db.exec(`ALTER TABLE ${rebuilt} RENAME TO ${table}`);
    for (const sql of dependents) db.exec(sql);
  }
  if (db.prepare("PRAGMA foreign_key_check").get()) {
    throw new Error("Publication formats migration failed foreign key validation.");
  }
}
