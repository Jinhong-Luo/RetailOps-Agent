"""公开分发边界、逐次客服调用与版本回放回归。全部样本均为合成数据。"""
import json
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "web/showcase"))
from extract_cases import replay
from local_evidence import attach_calls, validate


def call(text):
    return {"请求": {"messages": [{"role": "system", "content": "规则"},
                               {"role": "assistant", "content": "您好"},
                               {"role": "user", "content": text}]},
            "序": 1, "模型": "测试模型", "秒": 1, "消息": {"content": "答复"},
            "用量": {"inputTokens": 5, "outputTokens": 1, "cachedInputTokens": 2}}


class ShowcaseEvidenceTests(unittest.TestCase):
    def test_distribution(self):
        html = (ROOT / "docs/实验结果/六组全量实验-20261201/RetailOps-Agent-面试展示台.html").read_text(encoding="utf8")
        data = json.loads(html.split('<script id="bundle" type="application/json">')[1].split("</script>")[0])
        self.assertEqual(data["ecomPlan"]["pilot"], [1, 3])
        self.assertEqual(len(data["ecomPlan"]["formal"]), 33)
        self.assertNotIn("images", data["ecomPlan"])
        self.assertEqual(data["suiteStats"]["ecom"]["total"], 35)
        self.assertFalse({"ecom-1", "ecom-3"} & {q["id"] for q in data["questions"]})
        self.assertNotIn("ecomTasks", data)
        for case in data["cases"].values():
            for track in case["tracks"].values():
                self.assertNotIn("modelSteps", track)

    def test_attempt_boundary(self):
        track = {"turns": [{"轮次": 0}, {"轮次": 1, "原话": "查订单"}]}
        attach_calls(track, [call("上次开局"), call("查订单")], {})
        self.assertEqual(track["前序调用"], 1)
        self.assertEqual([x["调用索引"] for x in track["modelSteps"]], [1])
        self.assertEqual(track["modelSteps"][0]["turnIdx"], 1)

    def test_accounting(self):
        costs = {"题": {"指标": {"客服请求": 1, "客服输入": 5, "客服输出": 1, "客服缓存输入": 2}}}
        validate({"题": [call("查订单")]}, {}, costs)
        with self.assertRaises(ValueError):
            validate({"题": []}, {}, costs)
        hidden = call("查订单")
        hidden["请求"]["messages"][0]["content"] = "<scenario>"
        with self.assertRaises(ValueError):
            validate({"题": [hidden]}, {}, costs)

    def test_confirmation_needs_event(self):
        events = [["1", "顾客原话", "请改地址"],
                  ["2", "客服可见答复", '第1版作废，请核对第2版 [{"tool":"修改","args":{}}]'],
                  ["3", "顾客原话", "不确认第1版"],
                  ["4", "顾客原话", "已点击确认第2版"],
                  ["5", "服务实际事件", {"stage": "用户确认", "version": 2}]]
        result = replay({"evidence": events}, {"查询流水": [], "指标": {}, "工具实际触发": {}})
        self.assertEqual(result["turns"][0]["展示方案"]["version"], 2)
        self.assertNotIn("确认版本", result["turns"][1])
        self.assertEqual(result["turns"][2]["确认版本"], 2)
