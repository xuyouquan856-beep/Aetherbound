import { readingRecordStatements } from "./017-reading-records.js";

export const readingRecordTagStatements = [
  readingRecordStatements[0]
    .replace("CREATE TABLE reading_records", "CREATE TABLE reading_records_v23")
    .replace("'cyan','yellow','pink'", "'cyan','yellow','pink','green','purple'"),
  `ALTER TABLE reading_records_v23 ADD COLUMN tags_json TEXT NOT NULL DEFAULT '[]'
    CHECK(json_valid(tags_json) AND json_type(tags_json)='array')`,
  "INSERT INTO reading_records_v23 SELECT *, '[]' FROM reading_records",
  "DROP TABLE reading_records",
  "ALTER TABLE reading_records_v23 RENAME TO reading_records",
  ...readingRecordStatements.slice(1),
] as const;
