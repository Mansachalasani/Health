"""Run with synthetic accounts only. Check visible routes and unexpected requests."""

from ui import browser, start

errors = []
checks = [
    (
        0,
        "patient",
        [
            ("Visit History", "history"),
            ("Health Trends", "trends"),
            ("Prescriptions", "prescriptions"),
            ("Profile", "profile"),
            ("AI Assistant", "chat"),
        ],
    ),
    (2, "doctor", [("Find Patients", "patient-search"), ("Profile", "profile")]),
    (3, "organization", [("Users", "users"), ("Profile", "profile")]),
    (4, "admin", [("Users", "users"), ("Visits", "visits"), ("Profile", "profile")]),
]
for i, role, tabs in checks:
    page = start(i)
    page.on("pageerror", lambda e: errors.append(str(e)[:100]))
    page.on(
        "response",
        lambda r: (
            errors.append(str(r.status) + " " + r.url.split("?")[0])
            if r.status >= 400
            else None
        ),
    )
    assert page.url.endswith("/" + role), role
    for label, path in tabs:
        page.get_by_text(label, exact=True).last.click()
        page.wait_for_url("**/" + role + "/" + path)
        page.wait_for_timeout(1800)
        assert page.locator("body").inner_text().strip()
        print(role, path, "opened")
    page.close()
guest = browser.new_page(viewport={"width": 390, "height": 844})
guest.goto("http://localhost:3000/")
guest.get_by_text("Get Started", exact=True).click()
guest.get_by_text("Patient", exact=True).click()
guest.wait_for_url("**/signup?role=patient")
assert guest.locator("input").count() >= 3
guest.goto("http://localhost:3000/organization")
guest.wait_for_url("**/auth/login")
browser.close()
assert not errors, errors
print("Route checks passed")
