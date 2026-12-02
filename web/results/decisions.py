"""在目标适用性复核之后应用有证据编号的人工业务裁定。"""
from collections import Counter
import re


def apply_decisions(data, audit, decisions, verdicts, statuses):
    scores = {f"{q['id']}-{g}-R1": score for q in data["questions"] for g, score in q["scores"].items()}
    applied = {}
    for decision in decisions["位置裁定"]:
        position = decision["位置"]
        score = scores[position]
        if (position in applied or score["verdict"] != decision["原整题"]
                or decision["整题"] not in verdicts):
            raise ValueError("原整题结论与裁定记录不符或位置重复 " + position)
        record = audit[position]
        event_ids = {event[0] for event in record["evidence"]}
        if not set(decision["引用"]) <= event_ids:
            raise ValueError("找不到整题裁定引用的证据 " + position)
        goals = {goal["id"]: goal for goal in record["goals"]}
        for change in decision["目标调整"]:
            goal = goals[change["编号"]]
            if (goal["status"] != change["原判"] or change["判定"] not in statuses
                    or not set(change["引用"]) <= event_ids):
                raise ValueError("目标裁定与原判或证据不符 " + position)
            goal.update(status=change["判定"], reason=change["依据"], refs=change["引用"])
        counts = Counter(goal["status"] for goal in goals.values())
        score.update(verdict=decision["整题"], done=counts["满足"], unclear=counts["证据不足"],
                     eligible=len(goals) - counts["不适用"], na=counts["不适用"])
        applied[position] = decision
    data["decisions"] = applied
    data["decisionDate"] = decisions["日期"]
    data["sourceVersion"] = decisions["题源版本"]


def public_checks(audit, statuses):
    """公开页仅包含条款编号和判定，文字证据由本地页读取。"""
    public = {}
    for position, record in audit.items():
        goals = {goal["id"]: goal["status"] for goal in record["goals"]}
        process = {key: item[0] for key, item in record["process"].items()}
        if any(not re.fullmatch(r"[TAP]\d+", key) or value not in statuses
               for key, value in (*goals.items(), *process.items())):
            raise ValueError("公开分项含未知编号或判定 " + position)
        public[position] = {"goals": goals, "process": process}
    return public
