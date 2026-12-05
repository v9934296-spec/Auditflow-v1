import { supabaseAdmin } from "@/lib/supabase/admin";
import { listInstallationRepos } from "./app";

/** Mirrors the repositories an installation can access. Removed repos are soft-disconnected so paid audit history is preserved. */
export async function syncInstallationRepos(userId: string, installationId: number): Promise<number> {
  const db = supabaseAdmin();
  const repos = await listInstallationRepos(installationId);
  const { data, error } = await db.rpc("sync_installation_repositories", {
    p_user_id: userId,
    p_installation_id: installationId,
    p_repositories: repos.map((r) => ({
      github_repo_id: r.id,
      full_name: r.full_name,
      default_branch: r.default_branch,
      is_private: r.private,
    })),
  });
  if (error) throw error;
  return Number(data ?? 0);
}
