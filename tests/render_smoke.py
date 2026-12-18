"""Exercise the public landing page and low-memory mode without sending any records."""

import os
import resource

os.environ.update(RENDER="true", HB_LOCAL_LLM="0")
os.environ.pop("HB_DEMO_PASSWORD", None)
import web

client = web.app.test_client()


def request(path, **kw):
    return client.open(path, base_url="https://demo.test", **kw)


assert request("/healthz").status_code == 200
landing = request("/")
assert landing.status_code == 200 and b"/_expo/" in landing.data
assert b"demo-access" not in landing.data
assert request("/api/chat", method="POST").status_code == 401
assert len(web.encode("example")) == 384
assert web.local_reply("example", [], True) is None and web.lm is None
print(
    "Render smoke test passed. Peak RSS (MiB)",
    resource.getrusage(resource.RUSAGE_SELF).ru_maxrss // 1024,
)
