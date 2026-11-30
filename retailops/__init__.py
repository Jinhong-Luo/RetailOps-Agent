"""允许从源码仓库根目录直接导入零售服务。"""
from pathlib import Path

# 兼容已有的服务启动命令和直接使用仓库根目录的脚本。
__path__ = [str(Path(__file__).resolve().parents[1] / "src" / "retailops")]
