import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import 'dotenv/config';
import mysql from 'mysql2/promise';
import { getSecureConnectionOptions } from './mysql-security.js';

const sourcePath = path.resolve('server', 'data', 'reqra.sqlite');
if (!fs.existsSync(sourcePath)) throw new Error(`SQLite source database not found: ${sourcePath}`);
if (!process.argv.includes('--confirm')) {
  throw new Error('This import writes to MySQL. Re-run with --confirm after verifying the configured target database.');
}

for (const name of ['MYSQL_HOST', 'MYSQL_PORT', 'MYSQL_DATABASE', 'MYSQL_USER', 'MYSQL_PASSWORD']) {
  if (!process.env[name]) throw new Error(`Required MySQL setting ${name} is missing; values are not displayed.`);
}

const sqlite = new DatabaseSync(sourcePath, { readOnly: true });
const connection = await mysql.createConnection({
  host: process.env.MYSQL_HOST,
  port: Number(process.env.MYSQL_PORT),
  database: process.env.MYSQL_DATABASE,
  user: process.env.MYSQL_USER,
  password: process.env.MYSQL_PASSWORD,
  dateStrings: true,
  connectTimeout: 5000,
  ...getSecureConnectionOptions(),
});

function quoteIdentifier(identifier) {
  return `\`${String(identifier).replaceAll('`', '``')}\``;
}

function mysqlType(column, keyColumns) {
  const declared = String(column.type || '').toUpperCase();
  if (declared.includes('INT')) return 'BIGINT';
  if (/REAL|FLOAT|DOUBLE|NUMERIC|DECIMAL/.test(declared)) return 'DOUBLE';
  if (declared.includes('BLOB')) return 'LONGBLOB';
  if (column.name.endsWith('_at')) return 'DATETIME(3)';
  if (column.name.endsWith('_date') || ['work_date', 'login_date', 'effective_date'].includes(column.name)) return 'DATE';
  if (keyColumns.has(column.name)) return 'VARCHAR(191)';
  return 'LONGTEXT';
}

function mysqlDefault(value, type) {
  if (value === null || value === undefined) return '';
  const raw = String(value).trim();
  if (/^\(?datetime\(\s*'now'\s*\)\)?$/i.test(raw)) {
    return type === 'DATE' ? ' DEFAULT (CURRENT_DATE)' : ' DEFAULT CURRENT_TIMESTAMP(3)';
  }
  if (/^\(?date\(\s*'now'\s*\)\)?$/i.test(raw)) return ' DEFAULT (CURRENT_DATE)';
  if (/^-?\d+(?:\.\d+)?$/.test(raw)) return ` DEFAULT ${raw}`;
  if (/^null$/i.test(raw)) return ' DEFAULT NULL';
  if (raw.startsWith("'") && raw.endsWith("'")) {
    const literal = raw.slice(1, -1).replaceAll("''", "'");
    const escaped = literal.replaceAll('\\', '\\\\').replaceAll("'", "''");
    return ` DEFAULT ('${escaped}')`;
  }
  throw new Error(`Unsupported SQLite default expression for MySQL migration: ${raw}`);
}

function extractChecks(createSql) {
  const checks = [];
  const source = String(createSql || '');
  const matcher = /\bCHECK\s*\(/gi;
  let match;
  while ((match = matcher.exec(source))) {
    let depth = 1;
    let quote = '';
    let end = match.index + match[0].length;
    for (; end < source.length && depth > 0; end++) {
      const char = source[end];
      if (quote) {
        if (char === quote && source[end - 1] !== '\\') quote = '';
      } else if (char === "'" || char === '"' || char === '`') {
        quote = char;
      } else if (char === '(') {
        depth++;
      } else if (char === ')') {
        depth--;
      }
    }
    if (depth !== 0) throw new Error('Could not parse a SQLite CHECK constraint.');
    checks.push(source.slice(match.index, end).replace(/^\s*CHECK/i, 'CHECK'));
    matcher.lastIndex = end;
  }
  return checks;
}

function toMysqlDateTime(columnName, value) {
  if (typeof value !== 'string') return value;
  if (columnName.endsWith('_at')) {
    const match = value.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(?:\.(\d{1,3})\d*)?Z?$/);
    if (match) return `${match[1]} ${match[2]}.${(match[3] || '000').padEnd(3, '0')}`;
  }
  if (columnName.endsWith('_date') || ['work_date', 'login_date', 'effective_date'].includes(columnName)) {
    return value.slice(0, 10);
  }
  return value;
}

const tables = sqlite.prepare(
  "SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
).all();
if (tables.length === 0) throw new Error('SQLite database contains no application tables.');

const metadata = new Map();
for (const table of tables) {
  const tableName = String(table.name);
  const columns = sqlite.prepare(`PRAGMA table_info(${quoteIdentifier(tableName)})`).all();
  const foreignKeys = sqlite.prepare(`PRAGMA foreign_key_list(${quoteIdentifier(tableName)})`).all();
  const indexes = sqlite.prepare(`PRAGMA index_list(${quoteIdentifier(tableName)})`).all();
  const indexDetails = indexes.map((index) => ({
    ...index,
    columns: sqlite.prepare(`PRAGMA index_info(${quoteIdentifier(index.name)})`).all(),
    sql: sqlite.prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = ?").get(index.name)?.sql || null,
  }));
  const keyColumns = new Set(columns.filter((column) => column.pk).map((column) => column.name));
  for (const foreignKey of foreignKeys) keyColumns.add(foreignKey.from);
  for (const index of indexDetails) {
    for (const column of index.columns) if (column.name) keyColumns.add(column.name);
  }
  metadata.set(tableName, { ...table, columns, foreignKeys, indexes: indexDetails, keyColumns });
}

const [existingTables] = await connection.query('SHOW TABLES');
const existingNames = new Set(existingTables.map((row) => Object.values(row)[0]));
const sourceNames = new Set(tables.map((table) => String(table.name)));
if ([...existingNames].some((name) => !sourceNames.has(name))) {
  throw new Error('The MySQL target contains tables outside the SQLite schema; refusing to continue.');
}
for (const tableName of existingNames) {
  const [rows] = await connection.query(`SELECT COUNT(*) AS count FROM ${quoteIdentifier(tableName)}`);
  if (Number(rows[0].count) !== 0) throw new Error('The MySQL target already contains data; refusing to overwrite or merge it.');
}

const sourceForeignKeyErrors = sqlite.prepare('PRAGMA foreign_key_check').all();
if (sourceForeignKeyErrors.length) {
  throw new Error(`SQLite source contains ${sourceForeignKeyErrors.length} foreign-key violations; import aborted.`);
}

await connection.query('SET FOREIGN_KEY_CHECKS = 0');
try {
  for (const [tableName, table] of metadata) {
    if (!existingNames.has(tableName)) {
      const definitions = [];
      for (const column of table.columns) {
        const type = mysqlType(column, table.keyColumns);
        const nullability = column.notnull || column.pk ? ' NOT NULL' : ' NULL';
        const defaultValue = mysqlDefault(column.dflt_value, type);
        definitions.push(`${quoteIdentifier(column.name)} ${type}${nullability}${defaultValue}`);
      }
      const primaryColumns = table.columns.filter((column) => column.pk).sort((a, b) => a.pk - b.pk);
      if (primaryColumns.length) {
        definitions.push(`PRIMARY KEY (${primaryColumns.map((column) => quoteIdentifier(column.name)).join(', ')})`);
      }
      for (const index of table.indexes) {
        if (!index.unique || index.origin === 'pk' || index.columns.some((column) => !column.name)) continue;
        definitions.push(
          `UNIQUE KEY ${quoteIdentifier(index.name)} (${index.columns.map((column) => quoteIdentifier(column.name)).join(', ')})`
        );
      }
      for (const [index, check] of extractChecks(table.sql).entries()) {
        definitions.push(`CONSTRAINT ${quoteIdentifier(`chk_${tableName}_${index + 1}`)} ${check}`);
      }
      const ddl = `CREATE TABLE ${quoteIdentifier(tableName)} (${definitions.join(', ')}) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin`;
      await connection.query(ddl);
    } else {
      for (const column of table.columns) {
        const type = mysqlType(column, table.keyColumns);
        const nullability = column.notnull || column.pk ? ' NOT NULL' : ' NULL';
        const defaultValue = mysqlDefault(column.dflt_value, type);
        await connection.query(
          `ALTER TABLE ${quoteIdentifier(tableName)} MODIFY ${quoteIdentifier(column.name)} ${type}${nullability}${defaultValue}`
        );
      }
      await connection.query(
        `ALTER TABLE ${quoteIdentifier(tableName)} CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin`
      );
    }

    const [existingIndexes] = await connection.query(`SHOW INDEX FROM ${quoteIdentifier(tableName)}`);
    const existingIndexNames = new Set(existingIndexes.map((row) => row.Key_name));
    for (const index of table.indexes) {
      if (index.origin === 'pk' || existingIndexNames.has(index.name)) continue;
      if (index.partial) throw new Error(`Partial index ${index.name} cannot be represented safely in MySQL.`);
      if (index.unique && index.columns.every((column) => column.name) && !existingNames.has(tableName)) continue;
      if (index.columns.every((column) => column.name)) {
        const kind = index.unique ? 'UNIQUE ' : '';
        await connection.query(
          `CREATE ${kind}INDEX ${quoteIdentifier(index.name)} ON ${quoteIdentifier(tableName)} (${index.columns.map((column) => quoteIdentifier(column.name)).join(', ')})`
        );
      } else if (index.sql && /upper\s*\(\s*job_code\s*\)/i.test(index.sql)) {
        await connection.query(`CREATE UNIQUE INDEX ${quoteIdentifier(index.name)} ON ${quoteIdentifier(tableName)} ((UPPER(job_code)))`);
      } else {
        throw new Error(`Unsupported expression index ${index.name}; import aborted.`);
      }
    }
  }

  for (const [tableName, table] of metadata) {
    const groups = new Map();
    for (const foreignKey of table.foreignKeys) {
      if (!groups.has(foreignKey.id)) groups.set(foreignKey.id, []);
      groups.get(foreignKey.id).push(foreignKey);
    }
    for (const [id, foreignKeys] of groups) {
      const constraint = `fk_${tableName}_${id + 1}`;
      const [constraints] = await connection.execute(
        'SELECT CONSTRAINT_NAME FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = ? AND TABLE_NAME = ? AND CONSTRAINT_NAME = ?',
        [process.env.MYSQL_DATABASE, tableName, constraint]
      );
      if (constraints.length) continue;
      foreignKeys.sort((left, right) => left.seq - right.seq);
      const action = String(foreignKeys[0].on_delete).toUpperCase();
      if (!['CASCADE', 'SET NULL', 'RESTRICT', 'NO ACTION'].includes(action)) {
        throw new Error(`Unsupported foreign-key delete action ${action} on ${tableName}; import aborted.`);
      }
      await connection.query(
        `ALTER TABLE ${quoteIdentifier(tableName)} ADD CONSTRAINT ${quoteIdentifier(constraint)} FOREIGN KEY (${foreignKeys.map((key) => quoteIdentifier(key.from)).join(', ')}) REFERENCES ${quoteIdentifier(foreignKeys[0].table)} (${foreignKeys.map((key) => quoteIdentifier(key.to)).join(', ')}) ON DELETE ${action}`
      );
    }
  }

  await connection.beginTransaction();
  const importedCounts = {};
  for (const table of tables) {
    const tableName = String(table.name);
    const sourceRows = sqlite.prepare(`SELECT * FROM ${quoteIdentifier(tableName)}`).all();
    const columns = metadata.get(tableName).columns;
    const columnSql = columns.map((column) => quoteIdentifier(column.name)).join(', ');
    const placeholders = columns.map(() => '?').join(', ');
    const insert = `INSERT INTO ${quoteIdentifier(tableName)} (${columnSql}) VALUES (${placeholders})`;
    for (const row of sourceRows) {
      const values = columns.map((column) => toMysqlDateTime(column.name, row[column.name]));
      await connection.execute(insert, values);
    }
    importedCounts[tableName] = sourceRows.length;
  }
  await connection.commit();

  for (const [tableName, expected] of Object.entries(importedCounts)) {
    const [rows] = await connection.query(`SELECT COUNT(*) AS count FROM ${quoteIdentifier(tableName)}`);
    if (Number(rows[0].count) !== expected) {
      throw new Error(`Row count mismatch for ${tableName}: imported ${rows[0].count}, expected ${expected}.`);
    }
  }
  console.log(`Imported ${Object.values(importedCounts).reduce((sum, count) => sum + count, 0)} records across ${tables.length} tables.`);
  for (const [tableName, count] of Object.entries(importedCounts)) console.log(`${tableName}: ${count}`);
} catch (error) {
  await connection.rollback().catch(() => {});
  throw error;
} finally {
  await connection.query('SET FOREIGN_KEY_CHECKS = 1');
  sqlite.close();
  await connection.end();
}
