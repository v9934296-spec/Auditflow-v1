-- Preserve paid audit history when a user uninstalls the GitHub App or removes a repository.
-- Disconnected installations and repositories are marked with disconnected_at instead of hard-deleted,
-- so historical audits, findings, tickets, and alerts remain accessible to the user.

alter table public.github_installations
  add column if not exists disconnected_at timestamptz;

alter table public.repositories
  add column if not exists disconnected_at timestamptz;

create or replace function public.disconnect_github_installation(p_installation_id bigint)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  ts timestamptz := now();
begin
  update public.github_installations
    set disconnected_at = ts
    where id = p_installation_id;

  update public.repositories
    set disconnected_at = ts,
        monitoring_enabled = false
    where installation_id = p_installation_id
      and disconnected_at is null;
end;
$$;

revoke all on function public.disconnect_github_installation(bigint) from public, anon, authenticated;
grant execute on function public.disconnect_github_installation(bigint) to service_role;
