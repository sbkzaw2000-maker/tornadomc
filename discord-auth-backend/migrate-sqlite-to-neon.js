'use strict';

require('dotenv').config();

const fs = require('node:fs');
const Database = require('better-sqlite3');
const { Pool } = require('pg');

const sqlitePath = process.argv[2] || process.env.SQLITE_PATH;
if (!sqlitePath) {
  console.error('Usage: node migrate-sqlite-to-neon.js <path-to-auth.sqlite>');
  process.exit(1);
}
if (!process.env.DATABASE_URL) {
  console.error('Missing DATABASE_URL. Set the Neon connection string in your local .env file.');
  process.exit(1);
}
if (!fs.existsSync(sqlitePath)) {
  console.error(`SQLite file not found: ${sqlitePath}`);
  process.exit(1);
}

const sqlite = new Database(sqlitePath, { readonly: true, fileMustExist: true });
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 2,
  connectionTimeoutMillis: 10000
});

async function main() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    await client.query(`
      CREATE TABLE IF NOT EXISTS users (
        id BIGSERIAL PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        discord_id TEXT UNIQUE,
        can_create_projects BOOLEAN NOT NULL DEFAULT FALSE,
        created_at BIGINT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        user_id BIGINT REFERENCES users(id) ON DELETE CASCADE,
        csrf_token TEXT NOT NULL,
        expires_at BIGINT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS discord_oauth_states (
        state_hash TEXT PRIMARY KEY,
        session_hash TEXT NOT NULL,
        user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        expires_at BIGINT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS projects (
        id BIGSERIAL PRIMARY KEY,
        owner_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        kind TEXT NOT NULL,
        created_at BIGINT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
      CREATE INDEX IF NOT EXISTS oauth_states_expiry ON discord_oauth_states(expires_at);
    `);

    const counts = await client.query(`
      SELECT
        (SELECT COUNT(*) FROM users) AS users,
        (SELECT COUNT(*) FROM sessions) AS sessions,
        (SELECT COUNT(*) FROM discord_oauth_states) AS states,
        (SELECT COUNT(*) FROM projects) AS projects
    `);
    const existing = counts.rows[0];
    if (Object.values(existing).some((value) => Number(value) > 0)) {
      throw new Error('Neon database is not empty. Migration stopped to avoid overwriting existing data. Use a fresh Neon database or back up and reconcile its contents first.');
    }

    const users = sqlite.prepare(`
      SELECT id, email, password_hash, discord_id, can_create_projects, created_at
      FROM users ORDER BY id
    `).all();
    const sessions = sqlite.prepare(`
      SELECT token_hash, user_id, csrf_token, expires_at FROM sessions
    `).all();
    const states = sqlite.prepare(`
      SELECT state_hash, session_hash, user_id, expires_at FROM discord_oauth_states
    `).all();
    const projects = sqlite.prepare(`
      SELECT id, owner_id, name, kind, created_at FROM projects ORDER BY id
    `).all();

    for (const user of users) {
      await client.query(
        `INSERT INTO users (id, email, password_hash, discord_id, can_create_projects, created_at)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [user.id, user.email, user.password_hash, user.discord_id, Boolean(user.can_create_projects), user.created_at]
      );
    }
    for (const session of sessions) {
      await client.query(
        `INSERT INTO sessions (token_hash, user_id, csrf_token, expires_at)
         VALUES ($1, $2, $3, $4)`,
        [session.token_hash, session.user_id, session.csrf_token, session.expires_at]
      );
    }
    for (const state of states) {
      await client.query(
        `INSERT INTO discord_oauth_states (state_hash, session_hash, user_id, expires_at)
         VALUES ($1, $2, $3, $4)`,
        [state.state_hash, state.session_hash, state.user_id, state.expires_at]
      );
    }
    for (const project of projects) {
      await client.query(
        `INSERT INTO projects (id, owner_id, name, kind, created_at)
         VALUES ($1, $2, $3, $4, $5)`,
        [project.id, project.owner_id, project.name, project.kind, project.created_at]
      );
    }

    await client.query(`
      SELECT setval(pg_get_serial_sequence('users', 'id'), COALESCE((SELECT MAX(id) FROM users), 1), EXISTS(SELECT 1 FROM users));
      SELECT setval(pg_get_serial_sequence('projects', 'id'), COALESCE((SELECT MAX(id) FROM projects), 1), EXISTS(SELECT 1 FROM projects));
    `);

    await client.query('COMMIT');
    console.log('SQLite → Neon migration completed.');
    console.log(`Users: ${users.length}`);
    console.log(`Sessions: ${sessions.length}`);
    console.log(`Discord OAuth states: ${states.length}`);
    console.log(`Projects: ${projects.length}`);
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
    sqlite.close();
    await pool.end();
  }
}

main().catch((error) => {
  console.error('Migration failed:', error.message);
  process.exitCode = 1;
});
