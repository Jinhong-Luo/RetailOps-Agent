"""验证六组的开发服务入口沿用冻结的分组配置。"""
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
import httpx

from retailops.api import create_app
from retailops.core.six_groups import activate


class GroupConfigurationTests(unittest.TestCase):
    def test_final_and_basic_services_use_their_own_tools(self):
        for group_id, mode, expected_search in (("G2", "C", True), ("G3", "A", False)):
            with self.subTest(group=group_id), patch.dict(os.environ), tempfile.TemporaryDirectory() as temporary:
                group = activate(group_id)
                app = create_app(path=Path(temporary) / "store.db", transport=httpx.MockTransport(self._reply))
                with TestClient(app) as client:
                    agent = app.state.agent
                    self.assertEqual(agent.group, group)
                    self.assertEqual(agent.group.context, mode)
                    tools = {tool["function"]["name"] for tool in agent.schemas}
                    self.assertEqual("search_policy" in tools, expected_search)
                    account = next(iter(app.state.store.domain.seed["users"].values()))
                    token = client.post("/sessions", json={"email": account["email"]}).json()["token"]
                    headers = {"Authorization": "Bearer " + token}
                    response = client.post("/messages", headers=headers, json={
                        "revision": 0, "request_id": "group-check", "mode": "B", "message": "你好",
                    })
                    self.assertEqual(response.status_code, 200, response.text)
                    answer = response.json()
                    self.assertEqual(answer["reply"], "您好。")
                    self.assertEqual(answer["state"]["booking_waits"], [])

    @staticmethod
    def _reply(request):
        return httpx.Response(200, json={"choices": [{"message": {"role": "assistant", "content": "您好。"}}]})
