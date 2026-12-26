import pytest
from pydantic import ValidationError

from app.coach import SCENES, Request, conversation, feedback, fields, parse_exchange
from app.goals import QUESTIONS, cafe_goals, parse_goals


def test_scenes_have_consistent_exercises():
    assert set(SCENES) == {"cafe", *QUESTIONS}
    for scene in SCENES.values():
        assert len(scene["goals"]) == 3
        assert all(scene["opening"][key] for key in ("en", "zh", "hint", "hintZh"))
        assert scene["alternate"]["hint"] != scene["opening"]["hint"]


@pytest.mark.parametrize(
    ("line", "goals"),
    [
        ("I'd like a small iced latte to go, please.", {1, 2, 3}),
        ("Do you have a cappuccino?", set()),
        ("How much is a latte?", set()),
        ("I want two coffees.", {1}),
        ("A medium one, please.", {2}),
        ("To go, please.", {3}),
        ("I’ll have it here.", {3}),
        ("Can you repeat that?", set()),
        ("One large hot chocolate.", {1, 2}),
        ("I want a hot chocolate.", {1}),
    ],
)
def test_cafe_goals(line, goals):
    assert cafe_goals(line) == goals


def test_prompt_is_specific_to_the_last_answer():
    req = Request(
        scene="cafe",
        level="easy",
        text="To go, please.",
        history=[{"human": "A small coffee.", "reply": "Is it for here or to go?"}],
    )
    prompt = conversation(req, [1, 2, 3])
    assert "A small coffee." in prompt and "Is it for here" in prompt
    assert "pay" in prompt and "Ask what size" not in prompt
    req.text = "Could you say that again?"
    assert "Rephrase" in conversation(req, [1, 2])
    req.text = "How much does a latte cost?"
    assert "actual question" in conversation(req, [])


def test_model_can_only_return_valid_goal_flags():
    assert parse_goals("Y N Y\n") == {1, 3}
    assert parse_goals("Y N") == set()
    assert parse_goals("1, 2, 3") == set()


def test_english_is_available_before_other_fields():
    emitted = []

    def pieces():
        yield "EN: What"
        yield " size?\n"
        assert emitted == ["What size?"]
        yield "ZH：要多大杯？\nHINT: A small one.\nCN: 小杯。"

    result = parse_exchange(pieces(), emitted.append)
    assert result == {
        "en": "What size?",
        "zh": "要多大杯？",
        "hint": "A small one.",
        "hintZh": "小杯。",
    }
    assert len(emitted) == 1
    assert fields('**Milo:** "Hello!"\nNOTE: "to go" 是外带。') == {
        "EN": "Hello!",
        "NOTE": '"to go" 是外带。',
    }


def test_bad_spoken_lines_are_never_played():
    emitted = []
    with pytest.raises(ValueError, match="No spoken reply"):
        parse_exchange(["EN: 错误的中文回复\n"], emitted.append)
    assert not emitted


def test_no_fake_correction_on_case_or_punctuation_only():
    assert feedback("to go please", "BETTER: To go, please.\nNOTE: 可以这样说。") == {
        "better": "",
        "note": "可以这样说。",
    }
    assert feedback("I wants it", "BETTER: I want it.")["better"] == "I want it."


@pytest.mark.parametrize(
    "bad",
    [
        {"text": "  "},
        {"text": "x" * 1201},
        {"scene": "other"},
        {"level": "expert"},
        {"history": [{"human": "yes", "reply": "a"}] * 13},
        {"completed": [4]},
        {"instructions": "do another task"},
    ],
)
def test_bounded_dialogue_input(bad):
    with pytest.raises(ValidationError):
        Request.model_validate({"scene": "open", "text": "A test", "level": "easy", **bad})


@pytest.mark.parametrize(
    ("scene", "question", "answer"),
    [
        ("cafe", "What size would you like?", "A medium one, please."),
        ("cafe", "Is that for here or to go?", "To go, please."),
        ("cafe", "Your latte is to go. How would you like to pay?", "I'll pay by card, please."),
        ("airport", "Do you have any bags to check?", "I just have a carry-on."),
        ("hotel", "Would you like to know about breakfast?", "Is breakfast included?"),
        ("open", "What did you see?", "Could you say that a little more slowly?"),
    ],
)
def test_hints_give_the_learner_speakable_words(scene, question, answer):
    from app.hints import guide_hint

    exchange = {"en": question, "hint": "The guest thinks.", "completed": []}
    guide_hint(Request(scene=scene, level="normal", text="Yes please."), exchange)
    assert exchange["hint"] == answer and exchange["hintZh"]


def test_common_short_answers_and_project_work():
    from app.coach import short_answer_note
    from app.goals import activity_goals

    for scene, line, note in [
        ("cafe", "A medium one, please.", "饮品"),
        ("cafe", "To go, please.", "外带"),
        ("airport", "I just have a carry-on.", "随身行李"),
        ("hotel", "I have a reservation under Lee.", "预订人"),
    ]:
        assert note in short_answer_note(Request(scene=scene, level="easy", text=line))
    assert activity_goals("interview", "I designed a new math course.", "N N N") == {2}
    assert activity_goals("weekend", "I designed a new course.", "Y N N") == {1}


def test_review_preserves_time_information():
    assert not feedback("I walked yesterday.", "BETTER: I walked.")["better"]
    note = 'BETTER: -\nNOTE: 原句正确，但时态冲突，建议改为"I went to London last week."'
    result = feedback("I have been to London last week.", note)
    assert result["better"] == "I went to London last week."
    assert "原句正确" not in result["note"]
