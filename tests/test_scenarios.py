"""A custom practice room must be playable and self-contained, even offline."""

from threading import Event

import pytest
from pydantic import ValidationError

from app.coach import LEVELS, Request, conversation
from app.scenarios import (
    OPENING,
    PLAN,
    SceneRequest,
    generate_scene,
    opening_for,
    parse_plan,
    presenting,
)


def test_plan_is_shown_before_the_question_and_two_examples():
    log = []
    stop = Event()

    def tokens(stage, prompt, cancel):
        assert cancel is stop
        log.append(stage)
        if stage == "plan":
            assert "花店" in prompt and LEVELS["easy"] in prompt
            return [PLAN[2]["content"]]
        assert "Milo plays: 花店店员" in prompt and "说明想给谁买花" in prompt
        assert "DIFFERENT" in prompt and "Any colors?" in prompt
        return [OPENING[2]["content"]]

    def emit(event):
        assert event["plan"]["learner"] == "顾客"
        assert len(event["plan"]["goals"]) == 3
        log.append("preview")

    scene = generate_scene(
        SceneRequest(level="easy", topic="在花店挑花", variation=1, avoid="Any colors?"),
        LEVELS["easy"],
        tokens,
        emit,
        stop,
    )
    assert log == ["plan", "preview", "opening"]
    req = Request(scene=scene["id"], custom=scene, text="They're for my mom.", level="easy")
    next_turn = conversation(req, [1])
    assert "a florist" in next_turn
    assert "Encourage the guest to name a favorite flower or color" in next_turn
    assert scene["opening"]["en"].endswith("?")
    assert scene["opening"]["hint"] != scene["alternate"]["hint"]
    with pytest.raises(ValidationError):
        Request(scene="cafe", custom=scene, level="easy", text="Hi!")


def test_cancel_stops_before_spending_another_call():
    stop = Event()

    def interrupt(stage, prompt, cancel):
        assert stage == "plan"
        cancel.set()
        return [""]

    def no_preview(value):
        raise AssertionError("no preview should be emitted")

    assert not generate_scene(
        SceneRequest(topic="改变预约日期", level="normal"), "", interrupt, no_preview, stop
    )


@pytest.mark.parametrize("bad", ["-", "中文回答", "<b>Hello</b>", "Hi! Who are the flowers for?"])
def test_reject_malformed_hints(bad):
    raw = OPENING[2]["content"].replace("They're for my mom's birthday.", bad)
    with pytest.raises(ValidationError):
        opening_for(parse_plan(PLAN[2]["content"]), raw)


def test_normalize_minor_formatting_without_hiding_missing_goals():
    plan = PLAN[2]["content"].replace("ART: shop", "**ART**：unknown").replace("|", "｜")
    assert parse_plan(plan).art == "open"
    with pytest.raises((ValueError, KeyError)):
        parse_plan(plan.split("STEP3:")[0])
    with pytest.raises(ValidationError):
        SceneRequest(topic="  ", level="challenge")


@pytest.mark.parametrize("stage", ["plan", "opening"])
def test_malformed_model_data_gets_only_one_local_retry(stage):
    calls = []

    def reply(task, prompt, cancel):
        calls.append(task)
        if task == stage and calls.count(task) == 1:
            return ["incomplete"]
        return [PLAN[2]["content"] if task == "plan" else OPENING[2]["content"]]

    req = SceneRequest(topic="花店买花", level="easy")
    args = (req, "A2", reply, lambda event: None, Event())
    with pytest.raises((ValueError, KeyError)):
        generate_scene(*args)
    assert calls.count(stage) == 1
    calls.clear()
    scene = generate_scene(*args, retry_local=True)
    assert calls.count(stage) == 2 and scene["opening"]["en"].endswith("?")


def test_learner_inquiry_is_not_spoken_by_the_service_worker():
    data = PLAN[2]["content"].replace("说明想给谁买花", "询问鲜花价格")
    tasks = []

    def tokens(task, prompt, _):
        tasks.append(task)
        if task == "plan":
            return [data]
        assert "Milo: Hi! How can I help you?" in prompt
        return [
            "LEARNER: How much are the roses?\nCN: 玫瑰多少钱？\nALT: How much for these roses?\nALTZH: 这些玫瑰多少钱？"
        ]

    result = generate_scene(
        SceneRequest(topic="我想打听店里玫瑰的价格", level="easy"),
        "A2",
        tokens,
        lambda e: None,
        Event(),
    )
    assert tasks == ["plan", "questions"]
    assert result["opening"]["en"] == "Hi! How can I help you?"
    assert "roses" in result["opening"]["hint"]


def test_an_invitation_or_welcome_is_a_valid_opener():
    plan = parse_plan(PLAN[2]["content"])
    response = (
        OPENING[2]["content"]
        .replace("Hi! Who are the flowers for?", "Hi! Welcome to our flower shop.")
        .replace("您好！这花是送给谁的？", "您好，欢迎来到花店。")
    )
    assert opening_for(plan, response).opening.en == "Hi! Welcome to our flower shop."


def test_movie_title_quotes_survive_optional_line_wrapping():
    from app.scenarios import parse_lines

    spoken = 'I love "The Grand Budapest Hotel."'
    result = parse_lines('MILO: "What is your favorite movie?"\nLEARNER: ' + spoken)
    assert result["MILO"] == "What is your favorite movie?"
    assert result["LEARNER"] == spoken


@pytest.mark.parametrize(
    "topic,expected",
    [
        ("我当导游给旅行团介绍古城", True),
        ("给外国游客介绍家乡的小吃", True),
        ("我在餐厅当服务员，想给客人推荐当地的菜", True),
        ("我是新来的老师，向学生讲解图书馆借阅规则", True),
        ("I'm a sales rep. I'd like to demo this product.", True),
        ("我向导游问去古城的路", False),
        ("我想请店员为我推荐一件外套", False),
        ("我在餐厅向服务员询问价格", False),
        ("我参加工作面试，练习自我介绍", False),
        ("I'd like to ask a tour guide for directions.", False),
    ],
)
def test_scene_keeps_the_learner_on_the_correct_side_of_the_conversation(topic, expected):
    assert presenting(topic) is expected


def test_local_goals_match_the_visible_text_and_order():
    from app.coach import clean
    from app.goals import goal_prompt

    line = clean("How much\n   is the <bike>?")
    assert goal_prompt(["询问价格", "询问时间", "确认地点"], line) == (
        "1 询问价格\n2 询问时间\n3 确认地点\n原话：How much is the bike?"
    )
