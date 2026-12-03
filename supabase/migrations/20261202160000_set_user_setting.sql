-- Change one key (or one key inside an object key) of user_preferences.settings
-- in place, so concurrent writers never overwrite each other's keys.
-- Security invoker: RLS still limits signed-in users to their own row.
create or replace function public.set_user_setting(p_user uuid, p_path text[], p_value jsonb)
returns void
language sql
security invoker
set search_path = public
as $$
  update public.user_preferences
  set settings = case
    when array_length(p_path, 1) = 1
      then jsonb_set(coalesce(settings, '{}'::jsonb), p_path, p_value, true)
    else jsonb_set(
      jsonb_set(
        coalesce(settings, '{}'::jsonb),
        p_path[1:1],
        coalesce(settings -> p_path[1], '{}'::jsonb),
        true
      ),
      p_path, p_value, true)
  end
  where user_id = p_user;
$$;

grant execute on function public.set_user_setting(uuid, text[], jsonb) to authenticated, service_role;
