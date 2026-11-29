"""原生评测子进程使用项目按钮客服，并锁定 C 配置。"""
import os
from pathlib import Path
import runpy

try:
    root = Path(__file__).resolve().parents[2]
    runpy.run_path(str(root/"runtime/sitecustomize.py"))
    from customer_button import ButtonService
    ButtonService.context_mode = "C"
except Exception:
    os._exit(78)
