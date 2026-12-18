begin;
alter policy prescription_owner on storage.objects to authenticated
using (
 bucket_id='prescription-files' and
 (storage.foldername(storage.objects.name))[1]='prescriptions' and
 exists (select 1 from public.patients p where p.auth_user_id=auth.uid()
 and p.id::text=(storage.foldername(storage.objects.name))[2])
)
with check (
 bucket_id='prescription-files' and
 (storage.foldername(storage.objects.name))[1]='prescriptions' and
 exists (select 1 from public.patients p where p.auth_user_id=auth.uid()
 and p.id::text=(storage.foldername(storage.objects.name))[2])
);
commit;
