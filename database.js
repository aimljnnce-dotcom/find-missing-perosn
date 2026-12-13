const fs = require("node:fs");
const path = require("node:path");
const Database = require("better-sqlite3");

function openDatabase(databasePath) {
  fs.mkdirSync(path.dirname(databasePath), { recursive: true });
  const db = new Database(databasePath);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.exec(fs.readFileSync(path.join(__dirname, "db", "schema.sql"), "utf8"));
  const caseColumns = db.pragma("table_info(cases)");
  if (!caseColumns.some(column => column.name === "current_remarks")) {
    db.exec("ALTER TABLE cases ADD COLUMN current_remarks TEXT NOT NULL DEFAULT ''");
  }

  const shortIdPattern = /^FH-\d{4}-\d{3}$/;
  const legacyCases = db.prepare(
    "SELECT id, case_id, created_at FROM cases WHERE case_id NOT GLOB 'FH-????-???' ORDER BY created_at ASC, id ASC"
  ).all();
  if (legacyCases.length) {
    const migrateCases = db.transaction(() => {
      const updateCaseId = db.prepare("UPDATE cases SET case_id = ? WHERE id = ?");
      const usedByYear = new Map();
      for (const row of db.prepare("SELECT case_id FROM cases").all()) {
        if (!shortIdPattern.test(row.case_id)) continue;
        const match = row.case_id.match(/^FH-(\d{4})-(\d{3})$/);
        if (!match) continue;
        const numbers = usedByYear.get(match[1]) || new Set();
        numbers.add(Number(match[2]));
        usedByYear.set(match[1], numbers);
      }

      for (const row of legacyCases) {
        const year = String(row.created_at).slice(0, 4);
        const numbers = usedByYear.get(year) || new Set();
        let number = 1;
        while (numbers.has(number)) number += 1;
        numbers.add(number);
        usedByYear.set(year, numbers);
        const newId = `FH-${year}-${String(number).padStart(3, "0")}`;
        updateCaseId.run(newId, row.id);

        db.prepare("UPDATE notifications SET message = replace(message, ?, ?) WHERE message LIKE ?")
          .run(row.case_id, newId, `%${row.case_id}%`);
        db.prepare("UPDATE audit_log SET details = replace(details, ?, ?) WHERE details LIKE ?")
          .run(row.case_id, newId, `%${row.case_id}%`);
      }
    });
    migrateCases();
  }
  return db;
}

module.exports = { openDatabase };
