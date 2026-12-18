"""Synthetic regression tests for patient chat, with no external requests."""

from unittest.mock import patch
import web

row = dict(
    id="visit",
    visit_date="2026-01-01",
    symptoms="nauseous",
    heart_rate=72,
    systolic_bp=120,
    diastolic_bp=80,
)
history = []


def fetch(_, table, *args, **filters):
    if table == "chat_messages":
        assert (
            filters["patient_id"] == "eq.patient"
            and filters["session_id"] == "eq.session"
        )
        return history[:]
    if table == "patients":
        assert filters["id"] == "eq.patient"
        return [{"allergies": "test allergy"}]
    if table == "rpc/match_visits":
        assert args[1]["p"] == "patient"
        return [{"score": 0.8, "visit_id": "visit"}]
    assert table == "visits" and filters["patient_id"] == "eq.patient"
    return [] if "embedding" in filters else [row]


def ask(msg):
    result = web.respond(None, "patient", "session", msg, False)
    history.insert(0, {"message": msg})
    return result


with (
    patch.object(web, "db", fetch),
    patch.object(web, "free_answer", side_effect=AssertionError),
):
    assert "120/80" in ask("How are my recent vital signs?")[0]
    text, sources, _ = ask("i feel very nauseous right now")
    assert sources == ["visit"] and "sips" in text and "When" in text
    text = ask("do u have any over the counter medication for me?")[0]
    assert "nausea" in text and "allergies" in text and "Dimenhydrinate" not in text
    text = ask("Since yesterday and I can keep water down")[0]
    assert "When did" not in text and "Can you keep" not in text
    assert ask("I can't keep fluids down")[2]["route"] == "urgent"
    assert ask("vomiting blood")[2]["route"] == "urgent"
    history.clear()
    assert "nausea" not in ask("any OTC?")[0]
    row["symptoms"] = "unrelated"
    assert ask("I'm nauseous")[1] == []
print("Interview checks passed")

history.clear()
row["symptoms"] = "cold and fever"
with patch.object(web, "db", fetch):
    for message, expected in [
        ("i need some over the counter medication", "cold and fever"),
        ("fever", "How old"),
        ("32", "allergies"),
        ("no allergies", "medicines"),
    ]:
        text, _, _ = web.respond(None, "patient", "session", message, patient=False)
        assert expected in text and "Ask your care team" not in text, text
        history.insert(0, {"message": message})
    assert (
        "respiratory virus"
        in web.respond(
            None,
            "patient",
            "session",
            "What is the differential for fever and cough?",
            patient=False,
        )[0]
    )

with (
    patch.dict(web.os.environ, OPENROUTER_API_KEY="dummy", HB_SYNTHETIC_OPENROUTER="1"),
    patch.object(web.requests, "post") as post,
):
    for answer, allowed in [
        ("Consider COVID-19 or influenza.", True),
        ("Take 500 mg.", False),
    ]:
        post.return_value.json.return_value = {
            "usage": {"cost": 0},
            "model": "test:free",
            "choices": [
                {
                    "message": {
                        "content": web.json.dumps(
                            {"answer": answer, "topic": "unknown"}
                        )
                    }
                }
            ],
        }
        assert bool(web.free_answer("possible causes?", False)) == allowed
print("Doctor follow-up and output filter checks passed")
