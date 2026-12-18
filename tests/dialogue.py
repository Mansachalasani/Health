from unittest.mock import patch
import web
import conversation

for patient in (True, False):
    for enabled in (False, True):
        turns = []

        def db(_, table, *args, **params):
            if table == "chat_messages":
                assert params["patient_id"] == "eq.p" and params["session_id"] == "eq.s"
                return turns[:]
            return []

        with (
            patch.object(web, "db", db),
            patch.object(
                web,
                "free_answer",
                return_value=(None, "What temperature did you measure?", "test"),
            ),
        ):
            for message in (
                "I have a fever",
                "100f",
                "its stable, i dont feel anything else",
                "i feel stable",
            ):
                answer, _, metrics = web.respond(
                    None, "p", "s", message, enabled, patient
                )
                assert not any(t["message"] == answer for t in turns), answer
                if message != "I have a fever":
                    assert "what temperature" not in answer.lower()
                if message == "100f":
                    assert "37.8" in answer
                turns[:0] = [
                    dict(role="ai", message=answer, metrics=metrics),
                    dict(role="user", message=message),
                ]
            assert (
                web.respond(None, "p", "s", "104°F", enabled, patient)[2]["route"]
                == "urgent"
            )
assert conversation.remember("101f actually 102F", [])[3][1] == "102"
assert conversation.remember("I feel stable", [])[3] is None
print("Shared dialogue checks passed")
