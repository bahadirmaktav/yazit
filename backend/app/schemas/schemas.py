from __future__ import annotations

from typing import Any, List, Optional
from pydantic import BaseModel

from app.models.models import CustomTypeKind, MessageDirection, ScenarioKind


# ---------------------------------------------------------------------------
# Auth
# ---------------------------------------------------------------------------

class LoginRequest(BaseModel):
    username: str
    password: str


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"


class UserOut(BaseModel):
    id: int
    username: str
    is_active: bool

    model_config = {"from_attributes": True}


# ---------------------------------------------------------------------------
# Project
# ---------------------------------------------------------------------------

class ProjectCreate(BaseModel):
    name: str
    description: str = ""


class ProjectUpdate(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None


class ProjectOut(BaseModel):
    id: int
    name: str
    description: str

    model_config = {"from_attributes": True}


# ---------------------------------------------------------------------------
# Component
# ---------------------------------------------------------------------------

class ComponentCreate(BaseModel):
    name: str


class ComponentUpdate(BaseModel):
    name: Optional[str] = None


class ComponentOut(BaseModel):
    id: int
    project_id: int
    name: str

    model_config = {"from_attributes": True}


# ---------------------------------------------------------------------------
# Interface
# ---------------------------------------------------------------------------

class InterfaceCreate(BaseModel):
    name: str
    component_a_id: int
    component_b_id: int


class InterfaceUpdate(BaseModel):
    name: Optional[str] = None


class InterfaceOut(BaseModel):
    id: int
    project_id: int
    name: str
    component_a_id: int
    component_b_id: int

    model_config = {"from_attributes": True}


# ---------------------------------------------------------------------------
# Service
# ---------------------------------------------------------------------------

class ServiceCreate(BaseModel):
    name: str


class ServiceUpdate(BaseModel):
    name: Optional[str] = None


class ServiceOut(BaseModel):
    id: int
    interface_id: int
    name: str

    model_config = {"from_attributes": True}


# ---------------------------------------------------------------------------
# Message
# ---------------------------------------------------------------------------

class MessageCreate(BaseModel):
    name: str
    direction: MessageDirection


class MessageUpdate(BaseModel):
    name: Optional[str] = None
    direction: Optional[MessageDirection] = None


class MessageReorder(BaseModel):
    ids: List[int]   # servisteki mesaj id'leri, yeni sırasıyla


class MessageOut(BaseModel):
    id: int
    service_id: int
    name: str
    direction: MessageDirection
    order: int = 0

    model_config = {"from_attributes": True}


# ---------------------------------------------------------------------------
# Parameter
# ---------------------------------------------------------------------------

class ParameterCreate(BaseModel):
    name: str
    type_name: str
    order: int = 0
    collection_kind: Optional[str] = None   # None | "list" | "array"
    array_size: Optional[int] = None        # "array" ise zorunlu


class ParameterUpdate(BaseModel):
    name: Optional[str] = None
    type_name: Optional[str] = None
    order: Optional[int] = None
    collection_kind: Optional[str] = None
    array_size: Optional[int] = None


class ParameterOut(BaseModel):
    id: int
    message_id: int
    name: str
    type_name: str
    order: int
    collection_kind: Optional[str] = None
    array_size: Optional[int] = None

    model_config = {"from_attributes": True}


# ---------------------------------------------------------------------------
# CustomType
# ---------------------------------------------------------------------------

class TypeFieldCreate(BaseModel):
    name: str
    type_name: Optional[str] = None
    int_value: Optional[int] = None
    default_value: Optional[str] = None
    order: int = 0
    collection_kind: Optional[str] = None
    array_size: Optional[int] = None
    bit_width: Optional[int] = None


class TypeFieldUpdate(BaseModel):
    name: Optional[str] = None
    type_name: Optional[str] = None
    int_value: Optional[int] = None
    default_value: Optional[str] = None
    order: Optional[int] = None
    collection_kind: Optional[str] = None
    array_size: Optional[int] = None
    bit_width: Optional[int] = None


class TypeFieldOut(BaseModel):
    id: int
    custom_type_id: int
    name: str
    type_name: Optional[str]
    int_value: Optional[int]
    default_value: Optional[str]
    order: int
    collection_kind: Optional[str] = None
    array_size: Optional[int] = None
    bit_width: Optional[int] = None

    model_config = {"from_attributes": True}


class CustomTypeCreate(BaseModel):
    name: str
    kind: CustomTypeKind
    base_type: Optional[str] = "uint8"


class CustomTypeUpdate(BaseModel):
    name: Optional[str] = None


class CustomTypeOut(BaseModel):
    id: int
    project_id: int
    name: str
    kind: CustomTypeKind
    base_type: Optional[str] = None
    fields: List[TypeFieldOut] = []

    model_config = {"from_attributes": True}


# ---------------------------------------------------------------------------
# Test scenarios
# ---------------------------------------------------------------------------

class TestScenarioCreate(BaseModel):
    kind: ScenarioKind
    name: str
    component_id: Optional[int] = None   # COMPONENT için zorunlu
    steps: List[Any] = []


class TestScenarioUpdate(BaseModel):
    name: Optional[str] = None
    steps: Optional[List[Any]] = None


class TestScenarioOut(BaseModel):
    id: int
    project_id: int
    kind: ScenarioKind
    component_id: Optional[int]
    name: str
    steps: List[Any]


class ScenarioEntryCreate(BaseModel):
    scenario_id: int


class ScenarioEntryReorder(BaseModel):
    ids: List[int]


class ScenarioEntryOut(BaseModel):
    id: int
    component_id: int
    scenario_id: int
    order: int

    model_config = {"from_attributes": True}
