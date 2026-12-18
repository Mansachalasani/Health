"""Local patient interview. Never forward profile or visit text to external models."""

import re

patterns = {
    "cold": r"cold|runny nose|stuffy nose",
    "nausea": r"naus\w*|vomit\w*|throwing up|threw up|sick to my stomach",
    "headache": r"headaches?|migraine\w*|head hurts",
    "cough": r"cough\w*|sore throat|congestion",
    "fever": r"fever\w*|chills",
    "diarrhea": r"diarrh\w*|loose stools",
    "abdominal pain": r"stomachache|(?:abdominal|belly|stomach|tummy) (?:pain|ache|hurts|cramps)",
    "dizziness": r"dizz\w*|lightheaded",
}
otc = r"\botc\b|over.the.counter|what (?:can|should) i take|(?:any|suggest|recommend|which|what) (?:\w+ )?(?:medicin|medication|pills?)"
danger = (
    r"can[’\x27]?t breathe|vomit\w* (?:up )?blood|blood in (?:my )?vomit|coffee.ground vomit|black tarry stool|"
    r"worst headache|sudden severe headache|severe (?:abdominal|stomach|belly) pain|"
    r"passed out|fainted|swollen tongue|throat (?:is )?closing|one.sided weakness|gasping for air"
)
dehydration = r"(?:cant|can.t|cannot|unable to|can no longer) (?:keep|hold).{0,36}down|(?:not|barely) (?:urinating|peeing)|no urine"
care = {
    "cold": "Try rest, fluids and saline nasal spray for congestion.",
    "nausea": "Try small, frequent sips of water or oral rehydration solution. When you feel ready, try a little plain food. Avoid greasy meals.",
    "diarrhea": "Sip oral rehydration solution frequently and eat small meals as tolerated.",
    "headache": "Try resting in a quiet, dim room and sipping water.",
    "cough": "Rest and try warm drinks to soothe your throat.",
    "fever": "Rest, sip fluids and check your temperature if possible.",
    "dizziness": "Sit or lie down somewhere safe. Avoid driving or standing up suddenly.",
    "abdominal pain": "If the discomfort is mild, rest and take small sips of water.",
}


def find(text):
    return next(
        (
            k
            for k, v in patterns.items()
            if re.search(r"\b(?:" + v + r")\b", text, re.I)
        ),
        None,
    )


def interview(q, history):
    drug = bool(re.search(otc, q, re.I))
    current = find(q)
    if re.search(
        r"\b(?:resolved|gone now|feel fine now|no longer|not nauseous|no nausea)\b",
        q,
        re.I,
    ):
        return None
    if not drug and re.search(
        r"\b(?:record|history|visit|vitals?|readings?|summarize|latest|allergies|current medications)\b|what (?:is|does)|when did i",
        q,
        re.I,
    ):
        return None
    previous = None
    prior = []
    for h in history:
        if re.search(
            r"\b(?:resolved|gone now|feel fine now|no longer|no nausea|not nauseous|vitals?)\b",
            h["message"],
            re.I,
        ):
            break
        prior.append(h["message"])
        previous = find(prior[-1])
        if previous:
            if current and current != previous:
                previous = None
                prior = []
            break
    else:
        previous = None
    follow = re.search(
        r"^(?:yes|no|since|about|it|i |today|yesterday|\d|still|only|for |started|a few|mild|severe|worse|better|this morning|can |what else)",
        q,
        re.I,
    )
    symptom = current or (previous if drug or follow else None)
    if not (
        drug
        or symptom
        or re.search(r"\bi (?:feel|am feeling|have a pain)|my .+ hurts", q, re.I)
    ):
        return None
    return symptom, drug, " ".join([q] + prior).lower(), q.strip().lower()


def guidance(state, rows, profile):
    symptom, drug, story, current = state
    name = symptom or "this symptom"
    match = next(
        (
            r
            for r in sorted(rows, key=lambda x: x["visit_date"], reverse=True)
            if symptom
            and re.search(patterns[symptom], r.get("symptoms") or "", re.I)
            and not re.search(
                r"\b(no|denies|without|negative for)\b", r.get("symptoms") or "", re.I
            )
        ),
        None,
    )
    sources = [match["id"]] if match else []
    if symptom in ("nausea", "diarrhea") and re.fullmatch(
        r"(no|nope|no i can.t|i can.t)[.! ]*", current
    ):
        return (
            "If you mean you can’t keep fluids down, please seek urgent care now. If you feel faint or confused, call emergency services. Are you able to keep any water down?",
            [],
        )
    if drug:
        intro = f"Before choosing anything over the counter for {name}, the cause and your other medicines matter."
        if symptom == "nausea" and not any(profile.values()):
            intro += " Dimenhydrinate is an OTC option for motion sickness in some countries. It can cause drowsiness and isn't suitable for every cause of nausea."
        elif symptom == "headache" and not any(profile.values()):
            intro += " Acetaminophen is a common OTC pain reliever. Combining products containing it can harm the liver."
        flags = [
            k.replace("_", " ")
            for k in ("allergies", "current_medications", "medical_history")
            if profile.get(k)
        ]
        if flags:
            intro += (
                " Your profile has entries for "
                + ", ".join(flags)
                + ". Please confirm these are up to date."
            )
        return (
            intro
            + "\n\nI can’t prescribe or confirm a safe choice here. Ask a pharmacist to check interactions and allergies first.\n\n"
            + (
                "Did this start during travel or after a new medicine? "
                if symptom == "nausea"
                else ""
            )
            + (
                "What medicines or supplements are you taking, and do you have any allergies?"
                if symptom
                else "What symptoms are you treating, and when did they start?"
            )
        ), []
    if not symptom:
        return (
            "I’m sorry you’re feeling unwell. What’s bothering you most, and when did it start? If symptoms are severe or rapidly worsening, seek urgent care now.",
            [],
        )
    intro = f"I’m sorry you’re dealing with {name}."
    if match:
        intro += f" Your {match['visit_date'][:10]} visit also mentions {name}. That alone can’t tell us the cause today."
    questions = []
    if not re.search(
        r"\b(?:since|started|yesterday|today|morning|ago|hours?|days?|minutes?|weeks?)\b",
        story,
    ):
        questions.append("When did it start?")
    if symptom in ("nausea", "diarrhea"):
        if not re.search(r"^yes\b|keep .{0,25}down|able to drink|drinking fine", story):
            questions.append("Can you keep small sips of fluid down?")
        questions += [
            "Have you had severe belly pain, fever or blood in vomit or stool?",
            "Any new medicines, unusual food or chance of pregnancy?",
        ]
        warning = "Seek urgent care if you can’t keep fluids down or are passing very little urine. Severe pain, fainting or blood in vomit needs emergency care."
    else:
        questions += [
            {
                "headache": "Was it sudden or unusually severe?",
                "cold": "Is there a fever or trouble breathing?",
                "cough": "Are you short of breath or having chest pain?",
                "fever": "What temperature did you measure?",
                "abdominal pain": "Where exactly is the pain?",
                "dizziness": "Do you feel faint or is the room spinning?",
            }[symptom],
            "Is it getting worse, and what else are you noticing?",
        ]
        warning = "Get emergency help for sudden severe symptoms, breathing trouble, confusion, weakness or fainting. Seek medical care if symptoms persist or worsen."
    return "\n\n".join(
        [intro, " ".join(questions[:1]), care[symptom], warning]
    ), sources


def vitals(records):
    for row in sorted(records, key=lambda x: x["visit_date"], reverse=True):
        values = []
        if row.get("systolic_bp") and row.get("diastolic_bp"):
            values.append(
                f"Blood pressure {row['systolic_bp']}/{row['diastolic_bp']} mmHg"
            )
        for key, label, unit in [
            ("heart_rate", "Pulse", "bpm"),
            ("temperature", "Temperature", "°C"),
            ("oxygen_saturation", "Oxygen", "%"),
            ("respiratory_rate", "Breathing rate", "breaths/min"),
        ]:
            if row.get(key) is not None:
                values.append(f"{label} {row[key]} {unit}")
        if values:
            return (
                "The most recent vitals I found were recorded on "
                + row["visit_date"][:10]
                + ".\n\n"
                + "\n".join(values)
                + "\n\nThese readings are a snapshot. How are you feeling now, and were these taken at rest?"
            ), [row["id"]]
    return (
        "I couldn't find vitals in the visits reviewed. Do you have any current readings?",
        [],
    )


def categories(row):
    text = row.get("symptoms") or ""
    if re.search(r"\b(no|denies|without|negative for)\b", text, re.I):
        return []
    return [
        key
        for key, pattern in patterns.items()
        if re.search(r"\b(?:" + pattern + r")\b", text, re.I)
    ]


def consultation(question, history, selected, patient):
    """Continue one episode within this session. Never infer current symptoms from a chart."""
    messages = [question.lower()]
    for turn in history:
        text = turn["message"].lower()
        if re.search(
            r"new problem|new symptom|unrelated|resolved|gone now|^hello\b|^hi\b", text
        ):
            break
        messages.append(text)
        if re.search(otc, text) and any(find(t) for t in messages):
            break
    story = " ".join(messages)
    drug = bool(re.search(otc, messages[0]))
    ongoing = bool(re.search(otc, story)) and bool(
        re.search(
            r"^(yes|no|none|[0-9]|he |she |they |patient |only|about|adult)|allerg|meds|years? old",
            messages[0],
        )
        or find(question)
    )
    recorded = categories(selected) if selected else []
    subject = "you" if patient else "the patient"
    if not (drug or ongoing) or re.search(
        r"diagnos|differential|possible causes", question, re.I
    ):
        if not re.search(
            r"diagnos|differential|possible causes|what (?:could|might) (?:this|it) be",
            question,
            re.I,
        ):
            return None
        if re.search(r"recorded|previous|last visit|my diagnosis", question, re.I):
            return None
        if re.search(r"\b(cold|cough|fever)\b", story):
            return "A respiratory virus is one possibility. A cold, flu and COVID can overlap, so symptoms alone can’t confirm which it is. Is there any shortness of breath or worsening fever?"
        return "I need more information to narrow down possible causes. What is the main symptom right now?"
    current = next((find(t) for t in messages if find(t)), None)
    if not current:
        intro = (
            "The selected visit mentions " + " and ".join(recorded) + ". "
            if recorded
            else ""
        )
        return (
            intro
            + "OTC options depend on what needs relief now. Which symptom is bothering "
            + subject
            + " most?"
        )
    if not re.search(
        r"\b(adult|child|infant|years? old|aged? \d+|\d+ yo|elderly)\b", story
    ) and not any(re.fullmatch(r"[0-9]{1,3}", m) for m in messages):
        return f"For {current}, age affects which OTC products are appropriate. " + (
            "How old are you?" if patient else "How old is the patient?"
        )
    if not re.search(r"allerg", story):
        return "Before discussing an OTC product, are there any known drug allergies?"
    if not re.search(
        r"medications?|meds|medicines?|taking|supplements?",
        story.replace("over the counter medication", ""),
    ):
        return "What medicines or supplements are currently being taken, including combination cold products?"
    if current in ("fever", "headache"):
        return "Acetaminophen is commonly used for fever or pain. Liver disease and duplicate ingredients in cold products can make it unsafe. A pharmacist should verify suitability. How long has the symptom lasted?"
    return (
        care.get(current, "Rest and fluids may help.")
        + " A pharmacist can check OTC options against current medicines. Is the symptom worsening?"
    )
