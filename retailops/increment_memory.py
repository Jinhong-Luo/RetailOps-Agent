"""按本题冻结的来源和工具契约，读取已过滤的跨会话经验。"""
from hashlib import sha256
import json
from pathlib import Path

from .continual_memory import terms
from .memory_retrieval import Selection, applicable
from .task_wiki import TaskWiki

PREFIX = "本单账本、现行政策与顾客最新授权绝对优先，不得照搬旧字段。\n"
LIMIT = 400


def current_contract():
    root = Path(__file__).resolve().parents[1]
    h = sha256()
    for relative in ("retailops/domain.py","retailops/store.py","runtime/official_service.py","scripts/ecom_paired.py"):
        h.update(relative.encode())
        h.update((root / relative).read_bytes())
    return h.hexdigest()


class ScopedMemory:
    def __init__(self, folder, expected=None):
        self.folder = Path(folder)
        data = (self.folder / "snapshot.json").read_bytes()
        snapshot = json.loads(data)
        self.version = sha256(data).hexdigest()
        self.valid = snapshot["契约"] == (expected or current_contract())
        self.cards = snapshot["经验"] if self.valid else []
        self.directory = None
        if self.cards:
            manifest = self.folder / "manifest.json"
            if sha256(manifest.read_bytes()).hexdigest() != snapshot["目录指纹"]:
                raise ValueError("已过滤的目录指纹不符")
            self.directory = TaskWiki(self.folder)
            if set(self.directory.pages) != {c["id"] for c in self.cards}:
                raise ValueError("目录与同题来源过滤结果不一致")

    def select(self, message, state, history):
        scopes = set(applicable(message, state, history))
        needs = [str(n.get("evidence") or "") for n in state.get("needs", []) if n.get("status") in {"待办理","待补充","待确认"}]
        text = " ".join([message, *needs])
        query = terms(text)
        ranked = []
        for card in self.cards:
            overlap = len(query & terms(card["名称"] + " " + card["适用"]))
            if card["名称"] in scopes or (overlap >= 3 and card["主题"] in text):
                ranked.append((card["名称"] not in scopes, -overlap, card["id"], card))
        output, ids = "", []
        for _, _, ident, card in sorted(ranked):
            candidate = (output or PREFIX) + "〔" + card["名称"] + "〕" + card["方法"] + "\n"
            if len(ids) < 2 and len(candidate.encode()) <= LIMIT:
                ids.append(ident)
                output = candidate
        return Selection(tuple(ids), output)
