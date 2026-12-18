import os
from ui import *
from probe import login, url


def click(label):
    p.get_by_text(label, exact=True).last.click(timeout=8500)


def confirm_ai():
    p.get_by_text("Related visit entries", exact=False).last.wait_for(timeout=35000)
    print("RAG visible", p.url.split("?")[0])


p = start(0)
click("AI Assistant")
p.get_by_placeholder("Ask about your health...").fill("summarize my latest visit")
with p.expect_response("**/api/chat", timeout=45000) as reply:
    p.get_by_label("Send message").last.click()
assert reply.value.status == 200 and reply.value.json()["metrics"]["route"] == "rag"
confirm_ai()
p.close()
u, d = login(0), login(2)
base = url + "/rest/v1/org_user_mapping"
org = d.get(base + "?role=eq.doctor").json()[0]["org_id"]
r = u.post(base, json=dict(org_id=org, role="patient", user_id=u.uid))
r.raise_for_status()
try:
    p = start(2)
    click("Find Patients")
    p.get_by_text("Test Maya", exact=True).last.wait_for()
    click("Start visit")
    p.get_by_placeholder("72", exact=True).fill("73")
    p.get_by_placeholder("Describe any symptoms...").fill("mild headache")
    click("Save and review with AI")
    click("Summarize the latest visit")
    f = p.get_by_placeholder("Ask about saved visits or readings…")
    print("doctor input", f.input_value())
    with p.expect_response("**/api/chat", timeout=30000) as reply:
        p.get_by_label("Send message").last.click(timeout=4000)
    assert reply.value.status == 200 and reply.value.json()["metrics"]["route"] == "rag"
    confirm_ai()
finally:
    u.delete(base + "?org_id=eq." + org + "&user_id=eq." + u.uid).raise_for_status()
    browser.close()
