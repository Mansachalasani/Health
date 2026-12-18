begin;
create table private.invitations(token uuid default gen_random_uuid() primary key,org uuid references public.organizations,email text,kind text,expires timestamptz default now()+interval '10 minutes');
alter table private.invitations enable row level security;
revoke all on private.invitations from anon,authenticated;
create function public.invite_member(o uuid,e text,k text) returns uuid language plpgsql security definer set search_path='' as $$
declare t uuid;
begin
if not ((private.member(o,array['org_admin']) and k in ('field_doctor','org_admin')) or (private.member(o,array['doctor']) and k='patient')) then raise exception 'Not permitted'; end if;
insert into private.invitations(org,email,kind) values(o,lower(trim(e)),k) returning token into t;
return t;end $$;
revoke execute on function public.invite_member from public,anon;
grant execute on function public.invite_member to authenticated;
create or replace function private.new_user() returns trigger language plpgsql security definer set search_path='' as $$
declare d jsonb:=new.raw_user_meta_data; r text:=coalesce(d->>'role','patient'); n text:=coalesce(nullif(d->>'name',''),split_part(new.email,'@',1)); o uuid; invited uuid;
begin
if r not in ('patient','field_doctor','org_admin') then raise exception 'Invalid registration role';end if;
if d->>'invite' is not null then
update private.invitations set expires='-infinity' where token=(d->>'invite')::uuid and email=lower(new.email) and kind=r and expires>now() returning org into invited;
if not found then raise exception 'Invalid invitation';end if;
end if;
insert into public.user_roles(auth_user_id,role) values(new.id,r);
if r='patient' then
insert into public.patients(auth_user_id,name,email,phone,age,gender,address,emergency_contact_name,emergency_contact_phone,medical_history,allergies,current_medications) values(new.id,n,new.email,d->>'phone',nullif(d->>'age','')::int,d->>'gender',d->>'address',d->>'emergencyContactName',d->>'emergencyContactPhone',d->>'medicalHistory',d->>'allergies',d->>'currentMedications');
if invited is not null then insert into public.org_user_mapping(org_id,user_id,role) values(invited,new.id,r);end if;
else
if invited is not null then o:=invited; else
insert into public.organizations(name,address,phone,email,type) values(coalesce(nullif(d->>'orgName',''),n),d->>'orgAddress',d->>'orgPhone',d->>'orgEmail',case when r='org_admin' then '1' else '2' end) returning id into o;end if;
if r='field_doctor' then
insert into public.field_doctors(auth_user_id,name,email,phone,specialization,license_number,years_of_experience) values(new.id,n,new.email,d->>'phone',d->>'specialization',d->>'licenseNumber',nullif(d->>'yearsOfExperience','')::int);
else insert into public.admins(auth_user_id,name,email,phone) values(new.id,n,new.email,d->>'phone');end if;
insert into public.org_user_mapping(org_id,user_id,role) values(o,new.id,case when r='field_doctor' then 'doctor' else r end);
end if;
return new;end $$;
create policy manage_members on public.org_user_mapping for delete using(role='org_admin' and user_id!=auth.uid() and private.member(org_id,array['org_admin']));
commit;
