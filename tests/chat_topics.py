"""Synthetic checks. Run with PYTHONPATH=. python tests/chat_topics.py."""
from unittest.mock import patch
import web

row = dict(id="v", visit_date="2026-01-02", systolic_bp=120, diastolic_bp=80)
with patch.object(web,"db",side_effect=[[],[],[],[{"id":"v"}],[row]]):
    answer, ids, metrics = web.respond(None,"p","s","What was my last BP?")
    assert "120/80" in answer and ids == ["v"]
assert web.chart_answer("heart rate",[row],True)[1] == []
assert web.respond(None,"p","s","chest pain")[2]["route"] == "urgent"
assert web.respond(None,"p","s","which dose?")[2]["route"] == "restricted"
with patch.dict(web.os.environ, OPENROUTER_API_KEY="dummy",HB_SYNTHETIC_OPENROUTER="1"), patch.object(web.requests,"post") as post:
    post.return_value.json.return_value={"usage":{"cost":0},"model":"demo:free","choices":[{"message":{"content":'{"topic":"heart rate","answer":"Pulse measures heart rate."}'}}]}
    assert web.free_answer("beats per minute")[0] == "heart rate"
    assert post.call_args.kwargs["json"]["model"] == "openrouter/free"
    post.side_effect=web.requests.Timeout()
    assert web.free_answer("beats per minute") is None
print("Synthetic checks passed")
