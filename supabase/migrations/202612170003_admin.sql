begin;
grant insert(name) on public.organizations to authenticated;
create policy create_org on public.organizations for insert with check(private.is_admin());
create policy assign_doctor on public.org_user_mapping for insert with check(private.is_admin() and role='doctor' and exists(select from public.field_doctors where auth_user_id=user_id));
alter table public.patients add column banned boolean not null default false;
alter table public.admins add column banned boolean not null default false;
alter table public.field_doctors add column banned boolean not null default false;
create function private.active_user() returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from auth.users where id=auth.uid() and (banned_until is null or banned_until<now())) $$;
do $$ declare t text; begin
foreach t in array array['patients','field_doctors','admins','organizations','user_roles','visits','org_user_mapping','prescriptions','chat_messages'] loop
execute format('create policy active_account on public.%I as restrictive for all to authenticated using (private.active_user())',t);
end loop;end $$;
create function public.toggle_user_ban(uid uuid,ban boolean) returns void language plpgsql security definer set search_path='' as $$
begin
if not private.active_user() or not private.is_admin() or not exists(select from public.user_roles r where r.auth_user_id=uid and r.role!='admin') then raise exception 'Not allowed'; end if;
update auth.users set banned_until=case when ban then now()+interval '100 years' end where id=uid;
update public.patients set banned=ban where auth_user_id=uid;
update public.field_doctors set banned=ban where auth_user_id=uid;
update public.admins set banned=ban where auth_user_id=uid;
end $$;
revoke execute on function public.toggle_user_ban from public,anon;
grant execute on function public.toggle_user_ban to authenticated;
create or replace function public.invite_member(o uuid,e text,k text) returns uuid language plpgsql security definer set search_path='' as $$
declare t uuid;
begin
if not private.active_user() or not (((private.member(o,array['org_admin']) or private.is_admin()) and k in ('field_doctor','org_admin')) or (private.member(o,array['doctor']) and k='patient')) then raise exception 'Not permitted'; end if;
insert into private.invitations(org,email,kind) values(o,lower(trim(e)),k) returning token into t;
return t;end $$;
create or replace function public.index_visit(v uuid,modified timestamptz,vec extensions.vector) returns void language sql security definer set search_path='' as $$
update public.visits set embedding=vec where id=v and updated_at=modified and embedding is null and private.active_user() and private.clinical(patient_id) $$;
commit;