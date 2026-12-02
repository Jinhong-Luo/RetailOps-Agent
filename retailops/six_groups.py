"""六组批次共用的运行配置。未指定组号时沿用原入口。"""
import os
from dataclasses import dataclass


@dataclass(frozen=True)
class Group:
    context: str
    needs: bool
    service_reads: bool
    recover_earlier: bool = True
    memory: str = "关闭"

    @property
    def evidence(self):
        return self.context == "C"


GROUPS = {
    "G1": Group("原生", False, False),
    "G2": Group("C", True, True),
    "G3": Group("A", False, False),
    "G4": Group("A", True, False),
    "G5": Group("C", False, False),
    "G5b": Group("C", False, False, recover_earlier=False),
    "G6": Group("A", False, True),
    "G7p": Group("C", True, True, memory="目录"),
    "G7": Group("C", True, True, memory="主动"),
}


def current():
    key = os.getenv("RETAILOPS_SIX_GROUP")
    return GROUPS[key] if key else None


def activate(key):
    group = GROUPS[key]
    os.environ.update(RETAILOPS_SIX_GROUP=key, RETAILOPS_ALIGNED_ARM="full",
                      RETAILOPS_REFERENCE="无记忆", RETAILOPS_WIKI_MODE="关闭",
                      RETAILOPS_BOOKING_MODE="轻量", RETAILOPS_MODEL="gpt-6.2-sol@medium",
                      RETAILOPS_ECOM_REFUND="1", RETAILOPS_ECOM_BOOKING="1",
                      RETAILOPS_ECOM_PRODUCT="1")
    return group
