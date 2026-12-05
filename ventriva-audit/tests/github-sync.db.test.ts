import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { assertMaintenanceConnection, createIsolatedDatabaseName, resolveDisposableDatabase, type DisposableDatabase } from "./helpers/disposable-db";

const USER = "55555555-5555-4555-8555-555555555555";

describe("GitHub repository sync (postgres)", () => {
  let pool: pg.Pool;
  let target: DisposableDatabase;

  beforeAll(async () => {
    target = resolveDisposableDatabase({
      AUDITFLOW_TEST_ADMIN_URL: process.env["AUDITFLOW_TEST_ADMIN_URL"],
      AUDITFLOW_TEST_DATABASE_URL: process.env["AUDITFLOW_TEST_DATABASE_URL"],
    }, createIsolatedDatabaseName());
    const admin = new pg.Client({ connectionString: target.adminUrl });
    await admin.connect();
    try {
      const { rows } = await admin.query<{ db: string }>("select current_database() as db");
      assertMaintenanceConnection(rows[0]!.db, target);
      await admin.query("select pg_terminate_backend(pid) from pg_stat_activity where datname = $1 and pid <> pg_backend_pid()", [target.databaseName]);
      await admin.query(`drop database if exists ${target.databaseName}`);
      await admin.query(`create database ${target.databaseName}`);
    } finally {
      await admin.end();
    }

    const setup = new pg.Client({ connectionString: target.databaseUrl });
    await setup.connect();
    try {
      await setup.query(`
        create schema if not exists auth;
        create table auth.users (id uuid primary key, email text);
        create or replace function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
        do $$ begin
          create role anon nologin;
          create role authenticated nologin;
          create role service_role nologin bypassrls;
        exception when duplicate_object then null;
        end $$;
      `);
      const dir = path.join(process.cwd(), "supabase", "migrations");
      for (const file of ["0001_init.sql", "0010_preserve_audit_history.sql"]) {
        await setup.query(readFileSync(path.join(dir, file), "utf8"));
      }
      await setup.query("insert into auth.users (id, email) values ($1, 'sync@example.com')", [USER]);
      await setup.query("insert into public.github_installations (id, user_id, account_login, account_type) values (1, $1, 'audit-org', 'Organization')", [USER]);
      await setup.query(`
        insert into public.repositories (user_id, installation_id, github_repo_id, full_name, default_branch, is_private, monitoring_enabled)
        values ($1, 1, 10, 'audit-org/test', 'main', false, true)
      `, [USER]);
    } finally {
      await setup.end();
    }
    pool = new pg.Pool({ connectionString: target.databaseUrl });
  }, 60_000);

  afterAll(async () => {
    await pool?.end();
    if (!target) return;
    const admin = new pg.Client({ connectionString: target.adminUrl });
    await admin.connect();
    try {
      const { rows } = await admin.query<{ db: string }>("select current_database() as db");
      assertMaintenanceConnection(rows[0]!.db, target);
      await admin.query("select pg_terminate_backend(pid) from pg_stat_activity where datname = $1 and pid <> pg_backend_pid()", [target.databaseName]);
      await admin.query(`drop database if exists ${target.databaseName}`);
    } finally {
      await admin.end();
    }
  });

  const staleGithubList = JSON.stringify([
    { github_repo_id: 10, full_name: "audit-org/test", default_branch: "main", is_private: false },
  ]);

  it("does not let a stale sync reactivate repositories after uninstall disconnects the installation", async () => {
    const disconnectedAt = await pool.query<{ disconnected_at: Date | null }>(
      "select disconnected_at from public.repositories where github_repo_id = 10",
    );
    expect(disconnectedAt.rows[0]!.disconnected_at).toBeNull();

    await pool.query("select public.disconnect_github_installation(1)");

    const sync = await pool.query<{ synced: number }>(
      "select public.sync_installation_repositories($1::uuid, 1, $2::jsonb) as synced",
      [USER, staleGithubList],
    );
    expect(sync.rows[0]!.synced).toBe(0);

    const { rows } = await pool.query<{ repo_disconnected: Date | null; install_disconnected: Date | null; monitoring_enabled: boolean }>(`
      select r.disconnected_at as repo_disconnected,
             i.disconnected_at as install_disconnected,
             r.monitoring_enabled
      from public.repositories r
      join public.github_installations i on i.id = r.installation_id
      where r.github_repo_id = 10
    `);
    expect(rows[0]!.install_disconnected).not.toBeNull();
    expect(rows[0]!.repo_disconnected).not.toBeNull();
    expect(rows[0]!.monitoring_enabled).toBe(false);
  });
});
