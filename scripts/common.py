"""让直接运行的命令与可导入的评测模块共用源码路径及环境检查。"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from retailops.evaluation.environment import (
    ROOT, UPSTREAM, agent_args, digest, load_config, load_env, native_python,
    read_json, verify_upstream, write_json,
)
