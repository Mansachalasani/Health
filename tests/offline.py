import os
from ui import *
from probe import login, url
import uuid

s = login(0)
p = start(0)
p.get_by_text("Vitals Entry", exact=True).last.click()
marker = "Sync test " + uuid.uuid4().hex
p.get_by_placeholder("72", exact=True).fill("76")
p.get_by_placeholder("Describe any symptoms you're experiencing...").fill(marker)
p.context.set_offline(True)
p.get_by_text("Save Vitals", exact=True).last.click()
p.get_by_text("Saved on this browser.", exact=False).last.wait_for()
print("Offline save confirmed")


def count():
    r = s.get(
        url + "/rest/v1/visits", params={"select": "id", "symptoms": "eq." + marker}
    )
    r.raise_for_status()
    return len(r.json())


assert count() == 0
with p.expect_response(
    lambda r: r.request.method == "POST" and "/rest/v1/visits" in r.url, timeout=18000
) as res:
    p.context.set_offline(False)
print("Sync returned", res.value.status)
p.wait_for_timeout(1000)
p.context.set_offline(True)
p.context.set_offline(False)
p.wait_for_timeout(1000)
assert count() == 1
print("Exactly one saved visit")
browser.close()
