"""Shared conversational memory for a single authorized chart and session."""

import re

reading = re.compile(
    r"(?<![\d.])(\d{2,3}(?:\.\d+)?)\s*°?\s*(?:degrees?\s*)?(f(?:ahrenheit)?|c(?:elsius)?)\b",
    re.I,
)
stable = re.compile(
    r"\b(stable|unchanged|same|no other symptoms|nothing else|better|fine now|don.t feel anything else)\b",
    re.I,
)
repeat_temp = re.compile(
    r"(?:what|how|tell me|share|provide|know).{0,38}(?:temperature|how high|temp\b|reading)|how high (?:is|was)",
    re.I,
)


def remember(q, turns):
    previous = [t["message"] for t in turns if t.get("role") == "ai"]
    users = [t for t in turns if t.get("role", "user") == "user"]
    messages = [q]
    for user in users[:8]:
        if re.search(
            r"\b(new issue|new problem|unrelated|different question)\b",
            user["message"],
            re.I,
        ):
            break
        messages.append(user["message"])
    story = " ".join(messages)
    # Most recent explicit reading wins, including corrections in a single message.
    temp = next(
        (list(reading.finditer(m))[-1] for m in messages if reading.search(m)), None
    )
    if (
        previous
        and repeat_temp.search(previous[0])
        and re.fullmatch(r"\d{2,3}(?:\.\d+)?", q)
    ):
        temp = reading.search(q + ("F" if float(q) > 75 else "C"))
    return users, previous, story, temp


def temperature(q, story, temp, previous, patient):
    if (
        re.search(r"\b(why|how|explain)\b", q, re.I)
        and re.search(r"chills?|shiver", q, re.I)
        and "fever" in story.lower()
        and not reading.search(q)
    ):
        return "During a fever, the brain can raise the body’s target temperature. Until the body catches up, you can feel cold and shiver. Those muscle contractions generate heat."
    if not temp:
        return None
    measured = (
        reading.search(q)
        or re.fullmatch(r"\d{2,3}(?:\.\d+)?", q)
        and previous
        and repeat_temp.search(previous[0])
    )
    if (
        not measured
        and not stable.search(q)
        and not re.search(
            r"^(since|for |today|yesterday|it started|is that (?:a fever|high|normal)|what does that mean|how high|oral|ear|mouth|under the arm|armpit|forehead|rectal)",
            q,
            re.I,
        )
    ):
        return None
    if not measured and re.search(
        r"\b(new|pain|headache|vomiting|rash|worse|medication|otc)\b", q, re.I
    ):
        return None
    value = float(temp[1])
    c = (value - 32) * 5 / 9 if temp[2].lower().startswith("f") else value
    if not 25 <= c <= 48:
        return "That reading looks unusual. Could you check the number and whether the thermometer shows °F or °C?"
    both = (
        f"{value:g}°F ({c:.1f}°C)"
        if temp[2].lower().startswith("f")
        else f"{value:g}°C ({c * 1.8 + 32:.1f}°F)"
    )
    if (
        c >= 40
        or c < 35
        or (
            c >= 38
            and re.search(
                r"newborn|(?:[012]|one|two)[ -]months? old|weeks? old", story, re.I
            )
        )
    ):
        return f"{both} warrants immediate medical assessment. Please seek emergency care now."
    if measured and re.search(
        r"\b(otc|medication|medicine|take|why|pain|rash|vomiting)\b", q, re.I
    ):
        return None
    if not measured and re.search(
        r"^(oral|ear|mouth|under the arm|armpit|forehead|rectal)", q, re.I
    ):
        return f"Thanks, that helps interpret the {both} reading. Different measurement sites can give different results. Use the same site to track changes. How long has this been going on?"
    if stable.search(q) and not measured:
        if c >= 39:
            return f"Even if symptoms feel stable, {both} is high. Contact a clinician promptly for advice. Seek emergency help for confusion, a stiff neck or difficulty breathing."

        if previous and re.search(
            "stable|unchanged|staying steady|things are steady", previous[0], re.I
        ):
            return "Recheck with the same thermometer and method if symptoms change. Seek medical advice if the temperature rises, persists, or new symptoms develop."
        if re.search(r"nothing else|anything else|no other symptoms", q, re.I):
            return f"It’s reassuring that things are stable with no other symptoms reported. With the last reading of {both}, rest and fluids are reasonable for an otherwise healthy adult. For an infant or someone with weakened immunity, get medical advice promptly."
        return f"Thanks for the update. With things staying steady after {both}, watch for any new symptoms. Seek advice sooner for an infant or someone with weakened immunity."
    if not measured:
        return f"That timing helps put {both} in context. If the symptoms persist or worsen, arrange a medical review. Has anything changed since the reading?"
    interpretation = "below" if c < 38 else "at or above"
    reply = f"{both} is {interpretation} the commonly used fever threshold of 100.4°F (38°C). The measurement site matters."
    if not re.search(
        r"mouth|oral|ear|forehead|armpit|rectal|under the arm", story, re.I
    ):
        return reply + " How was it measured?"
    return (
        reply
        + " Watch for changes in symptoms and recheck with the same method if needed."
    )


def acceptable(answer, previous, temp):
    if not answer or answer in previous or answer.count("?") > 1:
        return False
    if temp and "?" in answer and repeat_temp.search(answer.split(".")[-1]):
        return False
    tokens = set(re.findall(r"\b\w{4,}\b", answer.lower()))
    for prior in previous[:3]:
        other = set(re.findall(r"\b\w{4,}\b", prior.lower()))
        if len(tokens) >= 6 and len(tokens & other) / len(tokens | other) >= 0.55:
            return False
    questions = re.findall(r"[^.!?\n]+\?", answer.lower())
    return not any(
        item.strip() in prior.lower() for prior in previous for item in questions
    )
