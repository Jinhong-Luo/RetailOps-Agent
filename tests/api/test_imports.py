"""旧服务命令和实验脚本应继续取得同一套接口与业务类型。"""
import unittest
from importlib import import_module


class ImportCompatibilityTests(unittest.TestCase):
    def test_original_service_imports(self):
        for original, current, name in (
            ("api", "api.application", "app"),
            ("api", "api.application", "create_app"),
            ("api", "api.schemas", "Turn"),
            ("agent", "core.agent", "Agent"),
            ("context", "core.context", "context"),
            ("plan_display", "core.plan_display", "customer_plan"),
            ("experience", "core.experience", "Experience"),
            ("domain", "adapters.tau_bench.domain", "Domain"),
            ("domain", "core.errors", "Issue"),
            ("store", "adapters.sqlite", "Store"),
        ):
            with self.subTest(module=original, name=name):
                old = import_module("retailops." + original)
                new = import_module("retailops." + current)
                self.assertIs(getattr(old, name), getattr(new, name))
