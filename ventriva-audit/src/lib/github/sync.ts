import { supabaseAdmin } from "@/lib/supabase/admin";
import { listInstallationRepos } from "./app";

/** Mirrors the repositories an installation can access. Removed repos are soft-disconnected so paid audit history is preserved. */
export async function syncInstallationRepos(userId: string, installationId: number): Promise<number> {
  const db = supabaseAdmin();
  const repos = await listInstallationRepos(installationId);
  if (repos.length) {
    const { error } = await db.from("repositories").upsert(
      repos.map((r) => ({ user_id: userId, installation_id: installationId, github_repo_id: r.id, full_name: r.full_name, default_branch: r.default_branch, is_private: r.private, disconnected_at: null })),
      { onConflict: "user_id,github_repo_id" },
    );
    if (error) throw error;
  }
  const keep = repos.map((r) => r.id);
  let disconnect = db
    .from("repositories")
    .update({ disconnected_at: new Date().toISOString(), monitoring_enabled: false })
    .eq("installation_id", installationId)
    .is("disconnected_at", null);
  if (keep.length) disconnect = disconnect.not("github_repo_id", "in", `(${keep.join(",")})`);
  const { error: discErr } = await disconnect;
  if (discErr) throw discErr;
  return repos.length;
}
