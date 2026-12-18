import os
import requests, json, concurrent.futures

settings = dict(
    i.strip().split("=", 1)
    for i in open(".env")
    if i.startswith("EXPO_PUBLIC_SUPABASE_")
)
url = settings["EXPO_PUBLIC_SUPABASE_URL"]
key = settings["EXPO_PUBLIC_SUPABASE_ANON_KEY"]
accounts = json.load(open(os.environ["HB_QA_ACCOUNTS"]))


def login(i):
    s = requests.Session()
    s.headers.update(apikey=key)
    r = s.post(url + "/auth/v1/token?grant_type=password", json=accounts[str(i)])
    if not r.ok:
        print(r.status_code)
        r.raise_for_status()
    s.headers["Authorization"] = "Bearer " + r.json()["access_token"]
    s.uid = r.json()["user"]["id"]
    return s


if __name__ == "__main__":
    s = login(0)
    for table in ["patients", "user_roles", "visits"]:
        r = s.get(url + "/rest/v1/" + table + "?select=id")
        print(table, r.status_code, len(r.json()) if r.ok else r.text[:120])
