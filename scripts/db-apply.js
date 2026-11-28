"use strict";

// Applies an idempotent SQL file (batches split on GO lines) to an Azure SQL database with Entra authentication.
//   node scripts/db-apply.js <file.sql> [server] [database]
// Server and database default to AZURE_SQL_SERVER / AZURE_SQL_DATABASE. Used by .github/workflows/db-migrate.yml
// for database/mdm/CalendarEvent.sql on podavo-mdm; `npm run db:migrate` (src/migrate.js) applies database/schema.sql.
const fs = require("node:fs/promises");
const sql = require("mssql");
const { createSqlConfig } = require("../src/database");

async function apply(file, server = process.env.AZURE_SQL_SERVER, database = process.env.AZURE_SQL_DATABASE) {
  const text = await fs.readFile(file, "utf8");
  const batches = text.split(/^\s*GO\s*$/gim).map((b) => b.trim()).filter(Boolean);
  const pool = await new sql.ConnectionPool(createSqlConfig({ ...process.env, AZURE_SQL_SERVER: server, AZURE_SQL_DATABASE: database })).connect();
  try {
    for (const batch of batches) await pool.request().batch(batch);
    console.log(`Applied ${batches.length} batch(es) of ${file} to ${database} on ${server}.`);
  } finally {
    await pool.close();
  }
}

if (require.main === module) {
  const [file, server, database] = process.argv.slice(2);
  if (!file) {
    console.error("Usage: node scripts/db-apply.js <file.sql> [server] [database]");
    process.exit(2);
  }
  apply(file, server, database).catch((error) => {
    console.error(`Could not apply ${file}:`, error.message);
    process.exitCode = 1;
  });
}

module.exports = { apply };
