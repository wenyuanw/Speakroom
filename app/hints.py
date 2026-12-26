"""Short, speakable alternatives for common turns and role mistakes in generated hints."""

import re

from .coach import Request


def guide_hint(req: Request, exchange: dict) -> None:
    line = exchange["en"].lower().replace("’", "'")
    hint = exchange["hint"]
    question = "?" in line

    def set_hint(en: str, zh: str):
        exchange.update(hint=en, hintZh=zh)

    if re.search(r"\b(?:bye|goodbye|see you later)[.!?\s]*$", req.text, re.IGNORECASE):
        return set_hint("Have a nice day!", "祝你今天愉快！")

    if req.scene == "cafe":
        if question:
            if re.search(
                r"how (?:would|will|do) you (?:like to )?pay|cash or card|paying (?:by|with)", line
            ):
                return set_hint("I'll pay by card, please.", "我想刷卡，谢谢。")
            if "for here" in line or "to go" in line or "take away" in line:
                return set_hint("To go, please.", "请帮我打包带走。")
            if re.search(r"\bsize\b|small.+large", line):
                return set_hint("A medium one, please.", "请给我中杯的。")
            if "hot or iced" in line or "hot or cold" in line:
                return set_hint("I'd like it iced, please.", "我想要冰的，谢谢。")
        elif re.match(r"^how much", req.text, re.IGNORECASE):
            return set_hint("I'll take one, please.", "请给我来一杯。")
    if req.scene == "hotel":
        if question and re.search(r"what (?:kind|type) of room", line):
            return set_hint("I'd like a quiet room, please.", "我想要一间安静的房间。")
        if question and "breakfast" in line and "included" not in line:
            return set_hint("Is breakfast included?", "房费含早餐吗？")
        if question and "key card" in line:
            return set_hint("Yes, could I get two key cards?", "好的，能给我两张房卡吗？")
        if not question and "breakfast" in line:
            return set_hint("Thank you. Where is the restaurant?", "谢谢。餐厅在哪里？")
    if req.scene == "airport" and question:
        if re.search(r"\b(window|aisle)\b", line):
            return set_hint("A window seat would be great.", "能给我一个靠窗的座位就太好了。")
        if re.search(r"(?:bags?|luggage|baggage) to check|checking (?:in )?any", line):
            return set_hint("I just have a carry-on.", "我只有一件随身行李。")
    if (
        not question
        and len(exchange["completed"]) == 3
        and req.scene in ("cafe", "airport", "hotel")
    ):
        return set_hint("Thank you for your help!", "谢谢你的帮助！")
    if not hint or re.match(
        r"(?:the (?:guest|customer|learner|applicant|passenger)|they (?:want|would|will|pay|ask|need)|guest:|milo:|\*)",
        hint,
        re.IGNORECASE,
    ):
        if question:
            return set_hint("Could you say that a little more slowly?", "能麻烦你再说慢一点吗？")
        return set_hint("Could you tell me more about that?", "能再多讲一点吗？")
