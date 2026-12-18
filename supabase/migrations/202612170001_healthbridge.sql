begin;
create extension if not exists vector with schema extensions;
set local search_path=public,extensions;
create table user_roles(id uuid primary key default gen_random_uuid(),auth_user_id uuid unique not null references auth.users on delete cascade,role text not null check(role in ('patient','field_doctor','org_admin','admin')),created_at timestamptz default now());
create table patients(id uuid primary key default gen_random_uuid(),auth_user_id uuid unique not null references auth.users on delete cascade,name text not null,email text,phone text,age int check(age between 0 and 130),gender text,address text,emergency_contact_name text,emergency_contact_phone text,medical_history text,allergies text,current_medications text,created_at timestamptz default now(),updated_at timestamptz default now());
create table field_doctors(id uuid primary key default gen_random_uuid(),auth_user_id uuid unique not null references auth.users on delete cascade,name text not null,email text,phone text,specialization text,license_number text,years_of_experience int,verified boolean default false,created_at timestamptz default now(),updated_at timestamptz default now());
create table admins(id uuid primary key default gen_random_uuid(),auth_user_id uuid unique not null references auth.users on delete cascade,name text not null,email text,phone text,permissions text[] default '{}',created_at timestamptz default now(),updated_at timestamptz default now());
create table organizations(id uuid primary key default gen_random_uuid(),name text not null,phone text,address text,email text,type text,verified boolean default false,created_at timestamptz default now(),updated_at timestamptz default now());
create table org_user_mapping(id uuid primary key default gen_random_uuid(),org_id uuid not null references organizations on delete cascade,user_id uuid not null references auth.users on delete cascade,role text not null check(role in ('doctor','patient','org_admin')),created_at timestamptz default now(),unique(org_id,user_id));
create index membership_by_user on org_user_mapping(user_id);
create table visits(id uuid primary key default gen_random_uuid(),patient_id uuid not null references patients on delete cascade,doctor_id uuid references field_doctors,visit_date timestamptz default now(),visit_type text not null default 'self_recorded',weight numeric,height numeric,systolic_bp int,diastolic_bp int,heart_rate int,temperature numeric,blood_sugar numeric,oxygen_saturation numeric,respiratory_rate int,symptoms text,diagnosis text,treatment_notes text,prescribed_medications text,follow_up_instructions text,location jsonb,chat_session_id text,created_at timestamptz default now(),updated_at timestamptz default now(),embedding vector(384));
create index visit_history on visits(patient_id,visit_date desc);
create table prescriptions(id uuid primary key default gen_random_uuid(),patient_id uuid not null references patients on delete cascade,prescription_name text not null,prescribed_date date not null,doctor_name text,notes text,file_path text,file_type text,original_filename text,created_at timestamptz default now(),updated_at timestamptz default now());
create table chat_messages(id uuid primary key default gen_random_uuid(),patient_id uuid not null references patients on delete cascade,author uuid not null default auth.uid() references auth.users on delete cascade,session_id text not null,role text check(role in ('user','ai')),message text not null,context_visits uuid[] default '{}',timestamp timestamptz default clock_timestamp(),metrics jsonb);
create index chat_by_session on chat_messages(author,patient_id,session_id,timestamp);
create schema if not exists private;
create function private.is_admin() returns boolean language sql stable security definer set search_path='' as $$ select exists(select from public.user_roles where auth_user_id=auth.uid() and role='admin') $$;
create function private.member(o uuid,roles text[]) returns boolean language sql stable security definer set search_path='' as $$ select exists(select from public.org_user_mapping where user_id=auth.uid() and org_id=o and role=any(roles)) $$;
create function private.care(u uuid) returns boolean language sql stable security definer set search_path='' as $$ select u=auth.uid() or exists(select from public.org_user_mapping m where m.user_id=u and m.role='patient' and private.member(m.org_id,array['doctor','org_admin'])) $$;
create function private.clinical(p uuid) returns boolean language sql stable security definer set search_path='' as $$ select exists(select from public.patients a where a.id=p and (a.auth_user_id=auth.uid() or exists(select from public.org_user_mapping m where m.user_id=a.auth_user_id and m.role='patient' and private.member(m.org_id,array['doctor'])))) $$;
create function private.owns(p uuid) returns boolean language sql stable security definer set search_path='' as $$ select exists(select from public.patients where id=p and auth_user_id=auth.uid()) $$;
do $$ declare t text; begin
foreach t in array array['patients','field_doctors','admins','organizations','user_roles','visits','org_user_mapping','prescriptions','chat_messages'] loop
execute format('alter table public.%I enable row level security',t);
execute format('revoke all on public.%I from anon,authenticated',t);
execute format('grant select on public.%I to authenticated',t);
end loop; end $$;
grant update(name,age,gender,phone,email,address,emergency_contact_name,emergency_contact_phone,medical_history,allergies,current_medications,updated_at) on patients to authenticated;
grant update(name,phone,email,specialization,license_number,years_of_experience,updated_at) on field_doctors to authenticated;
grant update(name,phone,email,updated_at) on admins to authenticated;
grant update(name,phone,email,address,updated_at) on organizations to authenticated;
grant insert,delete on org_user_mapping,chat_messages to authenticated;
grant insert,update,delete on prescriptions,visits to authenticated;
create policy roles on user_roles for select using(auth_user_id=auth.uid() or private.is_admin());
create policy readpatients on patients for select using(private.care(auth_user_id) or private.is_admin());
create policy patient_update on patients for update using(auth_user_id=auth.uid());
create policy doctor_directory on field_doctors for select using(auth.uid() is not null);
create policy doctor_update on field_doctors for update using(auth_user_id=auth.uid());
create policy admin_read on admins for select using(auth_user_id=auth.uid() or private.is_admin() or exists(select from org_user_mapping m where m.user_id=auth_user_id and private.member(m.org_id,array['org_admin'])));
create policy admin_update on admins for update using(auth_user_id=auth.uid());
create policy org_directory on organizations for select using(auth.uid() is not null);
create policy org_update on organizations for update using(private.member(id,array['org_admin']));
create policy memberships on org_user_mapping for select using(user_id=auth.uid() or private.member(org_id,array['doctor','org_admin']) or private.is_admin());
create policy consent on org_user_mapping for insert with check((user_id=auth.uid() and role='patient' and exists(select from patients where auth_user_id=auth.uid())) or (role='doctor' and private.member(org_id,array['org_admin']) and exists(select from field_doctors where auth_user_id=user_id)));
create policy revoke_consent on org_user_mapping for delete using(user_id=auth.uid() or (role!='org_admin' and private.member(org_id,array['org_admin'])));
create policy visit_read on visits for select using(exists(select from patients where id=patient_id));
create policy visit_author on visits for all using((private.owns(patient_id) and doctor_id is null and visit_type='self_recorded') or (private.clinical(patient_id) and exists(select from field_doctors where id=doctor_id and auth_user_id=auth.uid())));
create policy prescriptions_owner on prescriptions for all using(private.owns(patient_id));
create policy conversations on chat_messages for all using(author=auth.uid() and private.clinical(patient_id));
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values('prescription-files','prescription-files',false,10485760,array['image/png','image/jpeg','application/pdf','image/webp']);
create policy prescription_owner on storage.objects for all to authenticated using(bucket_id='prescription-files' and (storage.foldername(name))[1]='prescriptions' and exists(select from public.patients p where p.auth_user_id=auth.uid() and p.id::text=(storage.foldername(name))[2]));
create function private.new_user() returns trigger language plpgsql security definer set search_path='' as $$
declare d jsonb:=new.raw_user_meta_data; r text:=coalesce(d->>'role','patient'); n text:=coalesce(nullif(d->>'name',''),split_part(new.email,'@',1)); o uuid;
begin
if r not in ('patient','field_doctor','org_admin') then raise exception 'Invalid registration role';end if;
insert into public.user_roles(auth_user_id,role) values(new.id,r);
if r='patient' then
insert into public.patients(auth_user_id,name,email,phone,age,gender,address,emergency_contact_name,emergency_contact_phone,medical_history,allergies,current_medications) values(new.id,n,new.email,d->>'phone',nullif(d->>'age','')::int,d->>'gender',d->>'address',d->>'emergencyContactName',d->>'emergencyContactPhone',d->>'medicalHistory',d->>'allergies',d->>'currentMedications');
else
insert into public.organizations(name,address,phone,email,type) values(coalesce(nullif(d->>'orgName',''),n),d->>'orgAddress',d->>'orgPhone',d->>'orgEmail',case when r='org_admin' then '1' else '2' end) returning id into o;
if r='field_doctor' then
insert into public.field_doctors(auth_user_id,name,email,phone,specialization,license_number,years_of_experience) values(new.id,n,new.email,d->>'phone',d->>'specialization',d->>'licenseNumber',nullif(d->>'yearsOfExperience','')::int);
else insert into public.admins(auth_user_id,name,email,phone) values(new.id,n,new.email,d->>'phone');end if;
insert into public.org_user_mapping(org_id,user_id,role) values(o,new.id,case when r='field_doctor' then 'doctor' else r end);
end if;
return new;end $$;
create trigger healthbridge_profile after insert on auth.users for each row execute function private.new_user();
create function private.invalidate() returns trigger language plpgsql as $$
begin
if new.patient_id<>old.patient_id or new.doctor_id is distinct from old.doctor_id then raise exception 'Visit ownership cannot change';end if;
if (to_jsonb(new)-'embedding') is distinct from (to_jsonb(old)-'embedding') then new.embedding=null;new.updated_at=clock_timestamp();end if;
return new;end $$;
create trigger invalidate_vector before update on visits for each row execute function private.invalidate();
create function public.index_visit(v uuid,modified timestamptz,vec extensions.vector) returns void language sql security definer set search_path='' as $$
update public.visits set embedding=vec where id=v and updated_at=modified and embedding is null and private.clinical(patient_id) $$;
create function public.match_visits(p uuid,q extensions.vector) returns table(visit_id uuid,score float) language sql stable security invoker set search_path=public,extensions as $$
select id,1-(embedding <=> q) from public.visits where patient_id=p and embedding is not null and private.clinical(p) order by embedding <=> q limit 4 $$;
grant usage on schema private to authenticated;
revoke execute on function index_visit(uuid,timestamptz,extensions.vector),match_visits(uuid,extensions.vector) from public,anon;
grant execute on function index_visit(uuid,timestamptz,extensions.vector),match_visits(uuid,extensions.vector) to authenticated;
commit;
