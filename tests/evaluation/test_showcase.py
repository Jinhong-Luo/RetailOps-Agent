"""校验公开展示台的可复现数据与发布边界，无需访问私有证据包。"""

import json
from pathlib import Path
import re
import unittest

ROOT = Path(__file__).resolve().parents[2]
OUTPUT = ROOT / "docs/实验结果/六组全量实验-20261201"


def embedded(name, key):
    text = (OUTPUT / name).read_text(encoding="utf-8")
    return json.loads(
        text.split(f'<script id="{key}" type="application/json">', 1)[1].split(
            "</script>", 1
        )[0]
    )


class ShowcasePublicTests(unittest.TestCase):
    def test_all_positions_match_legacy_publication(self):
        data = embedded("RetailOps-Agent-面试展示台.html", "bundle")
        scores = embedded("六组实验结果.html", "score-data")
        audit = embedded("逐题复核.html", "audit-data")
        self.assertFalse(data["local"])
        self.assertEqual(len(data["questions"]), 106)
        self.assertEqual(data["decisions"], scores["decisions"])
        for new, old in zip(data["questions"], scores["questions"], strict=True):
            self.assertEqual(new["id"], old["id"])
            self.assertEqual(new["suite"], old["suite"])
            for group, row in old["scores"].items():
                versions, counts, _, checks = new["scores"][group]
                self.assertEqual(
                    [data["verdicts"][i] for i in versions],
                    [
                        row[k]
                        for k in ("frozen", "n13", "previous", "reviewed", "verdict")
                    ],
                )
                self.assertEqual(
                    counts, [row[k] for k in ("done", "eligible", "unclear", "na")]
                )
                self.assertEqual(checks, audit[f"{new['id']}-{group}-R1"])

    def test_incremental_memory_evidence(self):
        bundle = embedded("RetailOps-Agent-面试展示台.html", "bundle")
        result = bundle["metrics"]["increment"]
        self.assertEqual([r[:2] for r in result["业务"]], [
            ["G3", 65], ["G5b", 63], ["G5", 68], ["G2", 70], ["G7p", 64], ["G7", 65]
        ])
        self.assertEqual(result["经验"][1][1:4], [106, 0, 1])
        self.assertEqual(result["经验"][2][1:4], [21, 21, 0])
        self.assertEqual(result["配对"][-1][1:], [6, 5])
        self.assertEqual(result["回补配对"]["救回"], 10)
        self.assertEqual(len(result["安全补验"]["N23"]), 4)
        self.assertEqual(result["安全补验"]["合成对照"]["检出异常数"], 6)

    def test_public_cases_and_resources(self):
        path = OUTPUT / "RetailOps-Agent-面试展示台.html"
        text = path.read_text(encoding="utf-8")
        self.assertLessEqual(path.stat().st_size, 600000)
        self.assertNotRegex(text, r"1[3-9]\d{9}|(?i:cnjd)|(?:gift_card_|#W|JD)\d{5,}")
        self.assertNotRegex(text, r'<(?:script|link)[^>]+(?:src|href)="(?:https?:)?//')
        data = embedded(path.name, "bundle")
        self.assertEqual(
            set(data["cases"]), {"N13", "N02", "N05", "N29", "tau-32", "ecom-21"}
        )
        for case in data["cases"].values():
            self.assertEqual(set(case["tracks"]), {"G1", "G2"})
            for track in case["tracks"].values():
                self.assertTrue(track["turns"])
                self.assertIn("客服输入", track["metrics"])
        self.assertFalse((OUTPUT / "audit_chunks").exists())
