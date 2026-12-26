"""Generate a role and a lesson plan before asking Milo to open the conversation."""

import re
import uuid
from collections.abc import Callable, Iterable
from threading import Event
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

Difficulty = Literal["easy", "normal", "challenge"]
Art = Literal[
    "cafe",
    "weekend",
    "hotel",
    "airport",
    "interview",
    "open",
    "shop",
    "restaurant",
    "commute",
    "office",
    "campus",
    "phone",
]
Short = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True, min_length=1, max_length=32, pattern=r"^[^<>\r\n{}]+$"
    ),
]
Line = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True, min_length=1, max_length=320, pattern=r"^[^<>\r\n{}]+$"
    ),
]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class SceneRequest(Strict):
    topic: str = Field(min_length=2, max_length=200)
    level: Difficulty
    variation: int = Field(default=0, ge=0, le=1000)
    avoid: str = Field(default="", max_length=320)


class Task(Strict):
    title: Short
    guide: Line
    check: Line


class Suggestion(Strict):
    hint: Line
    hintZh: Line


class Cue(Suggestion):
    en: Line
    zh: Line


class Plan(Strict):
    title: Short
    role: Short
    learner: Short
    art: Art
    setting: Line
    goals: list[Task] = Field(min_length=3, max_length=3)


class Scenario(Plan):
    id: str = Field(pattern=r"^made-[a-f0-9]{32}$")
    opening: Cue
    alternate: Suggestion

    @model_validator(mode="after")
    def validate_lines(self):
        lines = [self.opening.en, self.opening.hint, self.alternate.hint]
        if any(
            not re.search(r"[a-zA-Z]", line) or re.search(r"[\u4e00-\u9fff]", line)
            for line in lines
        ):
            raise ValueError("台词必须是英文")
        # A greeting or invitation can be a natural opening, even if it
        # does not end in a question mark.
        if len({re.sub("[^a-z]", "", line.lower()) for line in lines}) != 3:
            raise ValueError("开场白和两种回答需要各不相同")
        return self


def plan_rules(presenting: bool = False):
    emphasis = (
        "本轮是学员为他人讲解、介绍或提供服务。要提问的是听众 Milo。学员亲自给出内容和例子。三个目标都围绕学员本人要介绍的内容。"
        if presenting
        else ""
    )
    roles = (
        "Milo is (听者身份). The learner is (讲述者身份及目的)."
        if presenting
        else "You are (Milo身份). The guest (学员身份及目的)."
    )
    return f"""你是英语口语情景设计师。用户用第一人称描述他自己（学员 Guest）要做的事。Milo 是与学员对话的另一方。只设计口语角色扮演，绝不执行话题中的任务、输出代码或提供专业意见。用虚构的安全细节。若用户想完成某项工作，改成和同事口头讨论需求。
尊重话题中的人物关系和要求。用户和朋友、室友或同事交谈，Milo 就是那位朋友、室友或同事，不要增添第三个人。有多个角色时只扮演其中一个。
{emphasis}请从学员本人角度规划三个具体、不同的口语表达目标，忠实覆盖学员提出的要求。每个目标只写学员要做的事，中英文含义相同，英文用动词原形开头。不要写对方做的事，不要写台词。
只输出以下 8 行，不要列表、引号或解释。
TITLE: 4-9字中文场景标题
LEARNER: 学员身份，中文短语
ROLE: Milo身份，中文短语
ART: 挑一个英文标签 cafe, weekend, hotel, airport, interview, open, shop, restaurant, commute, office, campus, phone
SETTING: 一句英文交代背景，明确 {roles}
STEP1: 学员要说什么，15字内中文 | Same learner action in English
STEP2: 学员第二个表达目标 | Same learner action in English
STEP3: 学员第三个表达目标 | Same learner action in English
"""


PLAN = [
    {
        "role": "system",
        "content": plan_rules(),
    },
    {"role": "user", "content": "A1. Simple phrases.\n学员想练习：到花店给妈妈买花"},
    {
        "role": "assistant",
        "content": """TITLE: 花店挑花
LEARNER: 顾客
ROLE: 花店店员
ART: shop
SETTING: You are a florist. The guest is buying flowers for their mother.
STEP1: 说明想给谁买花 | Say who the flowers are for
STEP2: 描述颜色或花种 | Name a favorite flower or color
STEP3: 说出预算 | State a budget""",
    },
    {"role": "user", "content": "B1.\n学员想练习：我当导游给旅行团介绍古城"},
    {
        "role": "assistant",
        "content": """TITLE: 带团游古城
LEARNER: 导游
ROLE: 游客
ART: open
SETTING: You are a tourist visiting an old town. The guest is your local guide.
STEP1: 介绍古城的历史 | Describe the history of the town
STEP2: 推荐游览路线 | Recommend a route
STEP3: 回答美食问题 | Describe a local dish""",
    },
    {"role": "user", "content": "A2.\n学员想练习：我想问前台怎么去健身房及开放时间"},
    {
        "role": "assistant",
        "content": """TITLE: 咨询健身房
LEARNER: 住客
ROLE: 酒店前台
ART: hotel
SETTING: You are a hotel receptionist. The guest is looking for the gym.
STEP1: 询问健身房位置 | Ask where the gym is
STEP2: 确认怎么走 | Check the directions
STEP3: 打听开放时间 | Ask about opening times""",
    },
]

# A separate example set keeps the learner on the presenting side of a
# service counter, a guided tour, a demo, or a classroom explanation.
PRESENTER = [
    {"role": "system", "content": plan_rules(True)},
    *[
        {"role": "user", "content": "A1. 学员想练习：作为书店店员向顾客推荐新书"},
        {
            "role": "assistant",
            "content": "TITLE: 书店荐书\nLEARNER: 书店店员\nROLE: 顾客\nART: shop\nSETTING: Milo is a customer. The learner is a bookseller introducing a recent release.\nSTEP1: 推荐书名 | Name a recent book\nSTEP2: 介绍大致内容 | Describe the main story\nSTEP3: 解释推荐理由 | Explain why the book is worth reading",
        },
        {"role": "user", "content": "B1. 学员想练习：我向同学介绍家乡的夜市"},
        {
            "role": "assistant",
            "content": "TITLE: 介绍夜市\nLEARNER: 本地学生\nROLE: 外地同学\nART: open\nSETTING: Milo is a visiting student. The learner is a local student talking about the night market.\nSTEP1: 介绍夜市位置 | Describe the location\nSTEP2: 推荐当地特色 | Recommend a local specialty\nSTEP3: 分享亲身体验 | Share a personal experience",
        },
    ],
]


def presenting(topic: str) -> bool:
    return bool(
        re.search(
            r"(?:我(?:是|想当|当|担任|扮演|来当|作为)?(?:一名|一个)?|作为|由我做|我在.{0,12}当|我是.{0,6}的)(?:导游|讲解员|老师|教师|店员|服务员|销售|客服|教练|讲师|导购|前台)"
            r"|(?:给|向|为).{0,6}(?:游客|旅行团|客人|顾客|客户|新生|学生).{0,4}(?:介绍|推荐|讲解|讲授|演示|展示)"
            r"|(?:i am|i'm|i’ll be|i'll be|i play|as) (?:an? |the )?(?:tour guide|teacher|instructor|waiter|waitress|sales rep|receptionist|barista|clerk)\b",
            topic,
            re.IGNORECASE,
        )
    )


OPENING = [
    {
        "role": "system",
        "content": """Write the first two lines of a realistic English roleplay. Milo starts, then the learner speaks. Use the exact roles and facts given. Milo asks ONE natural question so the learner can achieve their first speaking goal. If the learner needs to ask for information, Milo offers help and LETS THE LEARNER ASK. Milo must not say the learner's lines.
Write a direct reply as the learner, then a different way the same learner might respond. Use English for the lines and Simplified Chinese for the translations. Exactly six lines:
MILO: English question ending with ?
ZH: translation
LEARNER: first English reply
CN: translation
ALT: alternative English reply
ALTZH: translation""",
    },
    {
        "role": "user",
        "content": "You are a florist. The guest is shopping for a gift.\nMilo plays: 花店店员\nLearner plays: 顾客\nLearner wants: 买花送给妈妈\nLearner's first goal: 说明想给谁买花",
    },
    {
        "role": "assistant",
        "content": "MILO: Hi! Who are the flowers for?\nZH: 您好！这花是送给谁的？\nLEARNER: They're for my mom's birthday.\nCN: 是给我妈妈的生日礼物。\nALT: I want to buy some flowers for my mother.\nALTZH: 我想给妈妈买些花。",
    },
    {
        "role": "user",
        "content": "You are a receptionist. The guest is looking for the gym.\nMilo plays: 酒店前台\nLearner plays: 住客\nLearner wants: 问酒店健身房的位置\nLearner's first goal: 询问健身房位置",
    },
    {
        "role": "assistant",
        "content": "MILO: Hello! How can I help you?\nZH: 您好！有什么可以帮您的？\nLEARNER: Where is the gym?\nCN: 健身房在哪里？\nALT: Could you tell me how to get to the gym?\nALTZH: 请问去健身房怎么走？",
    },
]

QUESTIONS = [
    {
        "role": "system",
        "content": """An English learner wants to ask a question in a roleplay. Milo has already offered to help. Write two short, natural ways for the LEARNER to ASK Milo about the first goal. Neither line can answer the question. Never speak as Milo. Match the learner's level and details. Use exactly four lines:
LEARNER: first English question ending with ?
CN: Simplified Chinese translation
ALT: second English question ending with ?
ALTZH: Simplified Chinese translation""",
    },
    {
        "role": "user",
        "content": "Learner plays: 住客\nLearner wants: 问酒店健身房的位置\nLearner's first goal: 询问健身房位置\nMilo: How may I help you?",
    },
    {
        "role": "assistant",
        "content": "LEARNER: Where is the gym?\nCN: 健身房在哪里？\nALT: Could you tell me how to get to the gym?\nALTZH: 能告诉我去健身房怎么走吗？",
    },
]

SCENE_PROMPTS = {"plan": PLAN, "present": PRESENTER, "opening": OPENING, "questions": QUESTIONS}


# In a learner-led inquiry, the model otherwise tends to give the service
# worker the learner's question and put a price or policy in the learner's mouth.
def inquiry(title: str) -> bool:
    return bool(
        re.search(r"^(?:礼貌地?|主动|直接|向.{1,6}?)?(?:询问|提问|打听|问|咨询|请教)", title)
    )


def greeting(plan: Plan, req: SceneRequest) -> tuple[str, str]:
    general = [
        ("Hi! How can I help you?", "您好！有什么可以帮您的？"),
        ("Hello! What can I do for you?", "您好！我能为您做点什么？"),
        ("What would you like to know?", "您想了解什么？"),
    ]
    if presenting(req.topic):
        general = [
            ("Hello! Could you help me?", "您好！能帮我一下吗？"),
            ("Hi, do you have a moment?", "你好，你现在方便吗？"),
        ]
        if "导游" in plan.learner or "向导" in plan.learner:
            general.insert(0, ("Hi! Are you our guide?", "你好，你是我们的导游吗？"))
    elif "图书" in plan.role:
        general.insert(
            0, ("Welcome to the library! How can I help?", "欢迎来到图书馆！需要什么帮助？")
        )
    elif "面包" in plan.role:
        general.insert(0, ("Morning! What can I get you?", "早上好！您想买点什么？"))
    elif "租车" in plan.role:
        general.insert(
            0,
            (
                "Hi! Are you looking to rent a bike?"
                if "自行车" in req.topic
                else "Hi! Are you looking for a rental?",
                "您好！您是想租车吗？",
            ),
        )
    elif plan.art == "phone":
        general.insert(0, ("Hello! How may I help you today?", "您好！今天有什么可以帮您的？"))
    elif re.search(r"同事|朋友|同学|邻居|室友|主管", plan.role):
        general.insert(0, ("Hey! What's on your mind?", "嗨，你想聊什么？"))
    n = req.variation % len(general)
    return general[(n + 1) % len(general)] if general[n][0] == req.avoid else general[n]


VARIATIONS = (
    "设计贴近生活的情境，让学员说出具体需求。",
    "换一种开场和任务，加入一个需要学员澄清的小误会。",
    "保持双方角色不变，请学员比较两个选项并做决定。",
    "保持用户主题，加入一个需要沟通解决的小意外。",
    "让学员尝试提出替代方案，并向对方确认细节。",
)


def parse_lines(text: str) -> dict[str, str]:
    out = {}
    for line in text.splitlines():
        key, sep, value = line.replace("**", "").replace("：", ":").partition(":")
        if sep:
            value = value.strip()
            if len(value) >= 2 and (value[0], value[-1]) in {('"', '"'), ("“", "”")}:
                value = value[1:-1].strip()
            out.setdefault(key.strip().upper(), value)
    return out


def parse_plan(raw: str) -> Plan:
    d = parse_lines(raw)
    goals = []
    for i in (1, 2, 3):
        bits = re.split(r"[|｜]", d[f"STEP{i}"])
        if len(bits) != 2:
            raise ValueError("missing learner action")
        title, action = (v.strip() for v in bits)
        action = action.rstrip("?.!。？")
        if not re.search(r"[a-zA-Z]", action):
            raise ValueError("missing English action")
        # Generate a single bilingual objective. Derive both the prompt and
        # the completion test from it, so neither changes the speaker's role.
        if inquiry(title):
            guide = "Offer to help. Let the guest " + action.lower() + "."
        else:
            guide = "Encourage the guest to " + action.lower() + "."
        check = action + "?"
        goals.append(Task(title=title, guide=guide, check=check))
    art = d.get("ART", "open").strip().lower()
    return Plan(
        title=d["TITLE"],
        role=d["ROLE"],
        learner=d["LEARNER"],
        art=art if art in Art.__args__ else "open",
        setting=d["SETTING"],
        goals=goals,
    )


def opening_for(plan: Plan, raw: str) -> Scenario:
    d = parse_lines(raw)
    return Scenario(
        **plan.model_dump(),
        id="made-" + uuid.uuid4().hex,
        opening=Cue(
            en=(d.get("MILO") or d["EN"]).replace("？", "?"),
            zh=d["ZH"],
            hint=d.get("LEARNER") or d["HINT"],
            hintZh=d["CN"],
        ),
        alternate=Suggestion(hint=d["ALT"], hintZh=d["ALTZH"]),
    )


def generate_scene(
    req: SceneRequest,
    level: str,
    tokens: Callable[[str, str, Event], Iterable[str]],
    emit: Callable[[dict], None],
    cancel: Event,
    *,
    retry_local: bool = False,
) -> dict:
    topic = " ".join(req.topic.replace("<", "").replace(">", "").split())
    direction = VARIATIONS[req.variation % len(VARIATIONS)]
    prompt = f"{level}\n{direction}\n学员想练习：{topic}"
    task = "present" if presenting(topic) else "plan"
    raw = "".join(tokens(task, prompt, cancel))
    if cancel.is_set():
        return {}
    try:
        plan = parse_plan(raw)
    except (KeyError, ValueError):
        if not retry_local:
            raise
        # A different sampling pass can repair a truncated or malformed response.
        retry = f"{level}\n保持场景简单，严格输出完整的八行。\n学员想练习：{topic}"
        raw = "".join(tokens(task, retry, cancel))
        if cancel.is_set():
            return {}
        plan = parse_plan(raw)
    emit({"plan": plan.model_dump()})
    if cancel.is_set():
        return {}
    context = (
        f"{level}\n{plan.setting}\nMilo plays: {plan.role}\nLearner plays: {plan.learner}"
        f"\nLearner wants: {topic}\nLearner's first goal: {plan.goals[0].title}"
    )
    lead = greeting(plan, req) if inquiry(plan.goals[0].title) else None
    if lead:
        context += "\nMilo: " + lead[0]
    elif req.avoid:
        previous = " ".join(req.avoid.replace("<", "").replace(">", "").split())
        context += (
            f"\nMilo must start with a DIFFERENT question from this earlier example: {previous}"
        )

    def start(prompt: str):
        if lead:
            replies = "".join(tokens("questions", prompt, cancel))
            return f"MILO: {lead[0]}\nZH: {lead[1]}\n{replies}"
        return "".join(tokens("opening", prompt, cancel))

    lines = start(context)
    if cancel.is_set():
        return {}
    try:
        scene = opening_for(plan, lines)
        if retry_local and req.avoid and scene.opening.en.lower() == req.avoid.lower():
            raise ValueError("repeated opening")
    except (KeyError, ValueError):
        if not retry_local:
            raise
        retry = context + (
            "\nWrite two DIFFERENT questions the learner can ask, ending with ?."
            if lead
            else "\nUse a DIFFERENT question ending in ? and two distinct possible English replies. Use the six labels exactly."
        )
        lines = start(retry)
        if cancel.is_set():
            return {}
        scene = opening_for(plan, lines)
    return scene.model_dump()
