"""HTTP 请求、会话状态和业务回执的字段约束。"""
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Login(Input):
    email: str = Field(min_length=3, max_length=254)


class Action(Input):
    tool: str = Field(min_length=1, max_length=80)
    args: dict


class Plan(Input):
    revision: int = Field(ge=0)
    actions: list[Action] = Field(min_length=1, max_length=12)


class Version(Input):
    version: int = Field(gt=0)


class Execution(Version):
    request_id: str = Field(min_length=1, max_length=100)


class Turn(Input):
    message: str = Field(min_length=1, max_length=12000)
    mode: Literal["A", "B", "C"] = "B"
    revision: int = Field(ge=0)
    request_id: str = Field(min_length=1, max_length=100)


class State(BaseModel):
    user_id: str
    revision: int
    version: int
    phase: str
    confirmed_version: int | None
    actions: list[Action]
    booking_wait: dict | None = None
    booking_waits: list[dict] = Field(default_factory=list)
    needs: list[dict] = Field(default_factory=list)


class Answer(BaseModel):
    reply: str
    state: State
    sources: list[str]


class Receipt(BaseModel):
    allowed: bool
    version: int
    request_id: str
    items: list[dict] = Field(default_factory=list)
    results: list
    replayed: bool


class Decision(BaseModel):
    version: int
    allowed: bool
    code: str
    reason: str
    next_step: str
