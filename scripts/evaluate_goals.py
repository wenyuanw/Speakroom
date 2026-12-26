"""Small local-model regression set. Run with uv run python -m scripts.evaluate_goals.

The objectives are from eight generated rooms. Each sample is independent.
Labels mark only what the speaker expressed, including partial and unrelated
answers. This is a development check, not a general accuracy estimate.
"""

from threading import Event

from app.engine import Teacher
from app.goals import goal_prompt, parse_goals

CASES = [
    (
        ["询问租车价格", "问最晚还车时间", "确认还车地点"],
        [
            ("How much is the bike?", [1]),
            ("When should I bring it back?", [2]),
            ("Can I return it here?", [3]),
            ("When and where should I drop it off?", [2, 3]),
            ("I just need it for a few hours.", []),
        ],
    ),
    (
        ["询问借书数量", "确认借阅期限", "说明归还方式"],
        [
            ("How many books can I borrow?", [1]),
            ("When are the books due?", [2]),
            ("Can I put them in the return box?", [3]),
        ],
    ),
    (
        ["说明要退货", "解释不合脚", "请求换码"],
        [
            ("I want to take these back.", [1]),
            ("They do not fit my feet.", [2]),
            ("They are much too small.", [2]),
            ("Can I get a larger size?", [3]),
            ("I want to return these shoes because they are too small.", [1, 2]),
        ],
    ),
    (
        ["说明订单问题", "提出换货请求", "确认退货地址"],
        [
            ("The bag was green instead of blue.", [1]),
            ("Can I exchange it?", [2]),
            ("Is this the correct return address?", [3]),
            ("I have a laptop.", []),
        ],
    ),
    (
        ["请求加薪", "提及新项目", "强调成果"],
        [
            ("Could we talk about a raise?", [1]),
            ("I have recently led a new project.", [2]),
            ("I ran a new project that increased revenue by twenty percent.", [2, 3]),
            ("Can we talk in the morning?", []),
        ],
    ),
    (
        ["点一份意面", "说明花生过敏", "要求特殊处理"],
        [
            ("A plate of spaghetti, please.", [1]),
            ("I have a peanut allergy.", [2]),
            ("Could you cook it in a clean pan?", [3]),
            ("What a nice day!", []),
        ],
    ),
    (
        ["说明延期原因", "提议分阶段交付", "请求调整付款"],
        [
            ("Our supplier sent us the parts late.", [1]),
            ("Can we ship half today, and the rest on Friday?", [2]),
            ("I would like to change the payment terms.", [3]),
            ("Hello, is this Michael?", []),
        ],
    ),
    (
        ["说明需要改约", "告知新日期", "确认新时间"],
        [
            ("Could I reschedule my appointment?", [1]),
            ("Friday morning works for me.", [2]),
            ("Let me confirm, two o’clock?", [3]),
            ("Excuse me?", []),
        ],
    ),
]


def main():
    teacher = Teacher()
    stop = Event()
    total = exact = 0
    for titles, rows in CASES:
        for line, expected in rows:
            total += 1
            raw = "".join(teacher.tokens("custom_goals", goal_prompt(titles, line), stop))
            predicted = sorted(parse_goals(raw))
            if predicted == expected and len(raw.split()) == 3 and set(raw.split()) <= {"Y", "N"}:
                exact += 1
            else:
                print(" / ".join(titles), line, "→", raw.strip(), "expected", expected)
    print(f"{exact} / {total} exact matches")


if __name__ == "__main__":
    main()
