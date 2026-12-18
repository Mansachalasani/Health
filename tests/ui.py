import os
from playwright.sync_api import sync_playwright
import json

accounts = json.load(open(os.environ["HB_QA_ACCOUNTS"]))
pw = sync_playwright().start()
browser = pw.chromium.launch(executable_path="/usr/bin/chromium", args=["--no-sandbox"])


def start(i):
    p = browser.new_page(viewport={"width": 1250, "height": 850})
    p.set_default_timeout(8500)
    p.on("pageerror", lambda e: print("PAGEERROR", str(e)[:120]))
    p.on(
        "response",
        lambda r: (
            print("HTTP", r.status, r.url.split("?")[0][:95])
            if r.status >= 400
            else None
        ),
    )
    p.on(
        "requestfailed",
        lambda r: (
            print("FAIL", r.failure, r.url.split("?")[0][:95])
            if "supabase.co" in r.url
            else None
        ),
    )
    p.goto("http://localhost:3000/")
    p.get_by_text("Sign In", exact=True).first.click()
    p.locator("input").first.fill(accounts[str(i)]["email"])
    p.locator("input[type=password]").fill(accounts[str(i)]["password"])
    p.get_by_text("Sign In", exact=True).last.click()
    p.wait_for_timeout(3300)
    return p


def view(p):
    print(p.url.split("?")[0], p.locator("body").inner_text()[:330])


if __name__ == "__main__":
    for i in [0, 2, 3, 4]:
        p = start(i)
        view(p)
        p.close()
    browser.close()
