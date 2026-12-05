import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const findingChangeSql = readFileSync(path.resolve(process.cwd(), "supabase/migrations/0003_finding_not_retested.sql"), "utf8");
const preserveHistorySql = readFileSync(path.resolve(process.cwd(), "supabase/migrations/0010_preserve_audit_history.sql"), "utf8");

describe("finding_change migration", () => {
  it("adds not_retested without rewriting historical findings or policies", () => {
    expect(findingChangeSql.toLowerCase()).toContain("add value if not exists 'not_retested'");
    expect(findingChangeSql.toLowerCase()).not.toMatch(/\b(delete|update|drop|truncate)\b/);
    expect(findingChangeSql.toLowerCase()).not.toContain("create policy");
  });
});

describe("preserve audit history migration", () => {
  it("serializes repository sync against installation disconnects", () => {
    expect(preserveHistorySql).toContain("sync_installation_repositories");
    expect(preserveHistorySql.toLowerCase()).toContain("for update");
    expect(preserveHistorySql).toContain("installation.disconnected_at is not null");
    expect(preserveHistorySql).toContain("grant execute on function public.sync_installation_repositories(uuid, bigint, jsonb) to service_role");
  });
});
