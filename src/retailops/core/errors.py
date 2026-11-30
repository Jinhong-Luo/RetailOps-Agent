"""在接口、零售工具与存储之间传递可展示的业务错误。"""


class Issue(Exception):
    def __init__(self, code, reason, next_step, status=409):
        self.status = status
        self.data = dict(allowed=False, code=code, reason=reason, next_step=next_step)
        super().__init__(reason)
