"""Exercise the Render demo gate and low-memory mode without sending any records."""

import os
import secrets
import resource

os.environ.update(
    RENDER="true", HB_LOCAL_LLM="0", HB_DEMO_PASSWORD=secrets.token_urlsafe(32)
)
import web

client = web.app.test_client()


def request(path, **kw):
    return client.open(path, base_url="https://demo.test", **kw)


assert request("/healthz").status_code == 200
assert request("/admin").status_code == 401
assert request("/api/chat", method="POST").status_code == 401
assert (
    request("/demo-access", method="POST", data={"password": "incorrect"}).status_code
    == 401
)
resp = request("/demo-access", method="POST", data={"password": web.demo_password})
assert resp.status_code == 303 and "Secure" in resp.headers["Set-Cookie"]
assert request("/").status_code == 200
assert request("/api/chat", method="POST").status_code == 401
assert len(web.encode("example")) == 384
assert web.local_reply("example", [], True) is None and web.lm is None
print(
    "Render smoke test passed. Peak RSS (MiB)",
    resource.getrusage(resource.RUSAGE_SELF).ru_maxrss // 1024,
)
