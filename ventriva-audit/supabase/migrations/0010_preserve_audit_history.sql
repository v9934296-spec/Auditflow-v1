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

create or replace function public.sync_installation_repositories(
  p_user_id uuid,
  p_installation_id bigint,
  p_repositories jsonb
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  installation public.github_installations%rowtype;
  repo jsonb;
  keep_ids bigint[] := array[]::bigint[];
begin
  if jsonb_typeof(p_repositories) is distinct from 'array' then
    raise exception 'INVALID_REPOSITORY_PAYLOAD';
  end if;

  select * into installation
    from public.github_installations
    where id = p_installation_id
      and user_id = p_user_id
    for update;

  if not found or installation.disconnected_at is not null then
    return 0;
  end if;

  for repo in select value from jsonb_array_elements(p_repositories) loop
    keep_ids := array_append(keep_ids, (repo->>'github_repo_id')::bigint);
    insert into public.repositories (
      user_id, installation_id, github_repo_id, full_name, default_branch, is_private, disconnected_at
    ) values (
      p_user_id,
      p_installation_id,
      (repo->>'github_repo_id')::bigint,
      repo->>'full_name',
      repo->>'default_branch',
      (repo->>'is_private')::boolean,
      null
    )
    on conflict (user_id, github_repo_id) do update set
      installation_id = excluded.installation_id,
      full_name = excluded.full_name,
      default_branch = excluded.default_branch,
      is_private = excluded.is_private,
      disconnected_at = null;
  end loop;

  update public.repositories
    set disconnected_at = now(),
        monitoring_enabled = false
    where installation_id = p_installation_id
      and disconnected_at is null
      and not (github_repo_id = any(keep_ids));

  return jsonb_array_length(p_repositories);
end;
$$;

revoke all on function public.sync_installation_repositories(uuid, bigint, jsonb) from public, anon, authenticated;
grant execute on function public.sync_installation_repositories(uuid, bigint, jsonb) to service_role;
