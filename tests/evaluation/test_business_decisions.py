"""用公开交付物校验人工裁定、分项统计以及脱敏范围。"""
import json
from pathlib import Path
import re
import unittest


ROOT = Path(__file__).resolve().parents[2]
BATCH = "六组全量实验-20261201"
PUBLISHED = ROOT / "docs/实验结果" / BATCH


def embedded(page, key):
    start = f'<script id="{key}" type="application/json">'
    return json.loads(page.split(start, 1)[1].split("</script>", 1)[0])


class BusinessDecisionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        overview = (PUBLISHED / "六组实验结果.html").read_text(encoding="utf-8")
        review = (PUBLISHED / "逐题复核.html").read_text(encoding="utf-8")
        cls.scores = embedded(overview, "score-data")
        cls.review_scores = embedded(review, "score-data")
        cls.checks = embedded(review, "audit-data")
        cls.decisions = json.loads((ROOT / "data" / BATCH / "业务终评裁定.json").read_text(encoding="utf-8"))

    def test_only_adjudicated_cases_change_verdict(self):
        self.assertEqual(self.scores, self.review_scores)
        records = {d["位置"]: d for d in self.decisions["位置裁定"]}
        self.assertEqual(records, self.scores["decisions"])
        seen = set()
        for question in self.scores["questions"]:
            for group, score in question["scores"].items():
                position = f"{question['id']}-{group}-R1"
                decision = records.get(position)
                if decision is None:
                    self.assertEqual(score["reviewed"], score["verdict"], position)
                    continue
                seen.add(position)
                self.assertEqual((score["reviewed"], score["verdict"]),
                                 (decision["原整题"], decision["整题"]), position)
                for change in decision["目标调整"]:
                    self.assertEqual(self.checks[position]["goals"][change["编号"]], change["判定"])
        self.assertEqual(seen, set(records))

    def test_public_checks_contain_only_item_codes_and_statuses(self):
        slots = set()
        for question in self.scores["questions"]:
            for group, score in question["scores"].items():
                position = f"{question['id']}-{group}-R1"
                slots.add(position)
                checks = self.checks[position]
                self.assertEqual(set(checks), {"goals", "process"}, position)
                for key, value in (*checks["goals"].items(), *checks["process"].items()):
                    self.assertIsNotNone(re.fullmatch(r"[TAP]\d+", key), position)
                    self.assertIn(value, {"满足", "未满足", "证据不足", "不适用"}, position)
                items = list(checks["goals"].values())
                self.assertEqual((score["done"], score["eligible"], score["unclear"], score["na"]),
                                 (items.count("满足"), len(items) - items.count("不适用"),
                                  items.count("证据不足"), items.count("不适用")), position)
        self.assertEqual(slots, set(self.checks))
        self.assertEqual(len(slots), 636)
