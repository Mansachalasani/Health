import os
from probe import *
import uuid

p, t, d, o, a = list(concurrent.futures.ThreadPoolExecutor(5).map(login, range(5)))
base = url + "/rest/v1/"


def get(s, path):
    r = s.get(base + path)
    r.raise_for_status()
    return r.json()


pid = get(p, "patients?select=id")[0]["id"]
assert not get(t, "patients?id=eq." + pid)
assert not get(o, "patients?id=eq." + pid)
assert not p.post(base + "user_roles", json={"role": "admin", "auth_user_id": p.uid}).ok
assert not p.post(base + "rpc/toggle_user_ban", json=dict(uid=t.uid, ban=True)).ok
assert not p.post(base + "organizations", json=dict(name="forbidden")).ok
org = get(o, "org_user_mapping?role=eq.org_admin")[0]["org_id"]
assert not p.post(
    base + "rpc/invite_member", json=dict(o=org, e="invalid@example.com", k="org_admin")
).ok
assert o.post(
    base + "rpc/invite_member",
    json=dict(o=org, e="qa-invite@example.com", k="field_doctor"),
).ok
print("Admin, tenant and invitation permissions passed")
path = "prescriptions/" + pid + "/" + str(uuid.uuid4()) + ".pdf"
api = url + "/storage/v1/object/"
r = p.post(
    api + "prescription-files/" + path,
    data=b"%PDF-1.4\n% synthetic QA\n%%EOF",
    headers={"Content-Type": "application/pdf"},
)
print("Upload", r.status_code)
r.raise_for_status()
assert not t.get(api + "authenticated/prescription-files/" + path).ok
assert p.get(api + "authenticated/prescription-files/" + path).ok
assert p.post(api + "sign/prescription-files/" + path, json={"expiresIn": 60}).ok
r = p.post(
    base + "prescriptions",
    json=dict(
        patient_id=pid,
        prescription_name="Fictional test",
        prescribed_date="2025-01-01",
        file_path=path,
    ),
    headers={"Prefer": "return=representation"},
)
r.raise_for_status()
key = r.json()[0]["id"]
assert not get(t, "prescriptions?id=eq." + key)
assert p.delete(base + "prescriptions?id=eq." + key).ok
assert p.delete(api + "prescription-files", json={"prefixes": [path]}).ok
print("Private storage, signed URL, prescriptions and cleanup passed")
