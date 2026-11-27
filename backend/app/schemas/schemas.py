from __future__ import annotations

import re
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional
from pydantic import BaseModel, field_serializer, field_validator

from app.models.models import CustomTypeKind, MessageDirection, ProjectRole, ScenarioKind


def _iso_utc(v: datetime) -> str:
    # SQLite zaman dilimini saklamaz; kayıtlar UTC yazılır
    if v.tzinfo is None:
        v = v.replace(tzinfo=timezone.utc)
    return v.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


# ---------------------------------------------------------------------------
# Auth
# ---------------------------------------------------------------------------

class LoginRequest(BaseModel):
    username: str
    password: str


USERNAME_PATTERN = r"^[A-Za-z0-9][A-Za-z0-9._-]{2,31}$"
PASSWORD_MIN = 8
PASSWORD_MAX = 128


class RegisterRequest(BaseModel):
    username: str
    password: str

    @field_validator("username")
    @classmethod
    def _username(cls, v: str) -> str:
        v = v.strip()
        if not re.match(USERNAME_PATTERN, v):
            raise ValueError(
                "Kullanıcı adı 3–32 karakter olmalı; harf, rakam, nokta, tire ve alt çizgi içerebilir "
                "ve harf ya da rakamla başlamalı"
            )
        return v

    @field_validator("password")
    @classmethod
    def _password(cls, v: str) -> str:
        if not PASSWORD_MIN <= len(v) <= PASSWORD_MAX:
            raise ValueError(f"Parola {PASSWORD_MIN}–{PASSWORD_MAX} karakter olmalı")
        return v


class AuthConfig(BaseModel):
    registration_enabled: bool


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"


class UserOut(BaseModel):
    id: int
    username: str
    is_active: bool

    model_config = {"from_attributes": True}


class ApiTokenCreate(BaseModel):
    name: str
    read_only: bool = False

    @field_validator("name")
    @classmethod
    def _name(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Token adı boş olamaz")
        if len(v) > 80:
            raise ValueError("Token adı en fazla 80 karakter olabilir")
        return v


class ApiTokenOut(BaseModel):
    id: int
    name: str
    prefix: str
    read_only: bool
    created_at: datetime
    last_used_at: Optional[datetime] = None

    model_config = {"from_attributes": True}

    @field_serializer("created_at")
    def _created(self, v: datetime) -> str:
        return _iso_utc(v)

    @field_serializer("last_used_at")
    def _used(self, v: Optional[datetime]) -> Optional[str]:
        return _iso_utc(v) if v else None


class ApiTokenCreated(ApiTokenOut):
    token: str   # düz değer — yalnızca bu cevapta döner


# ---------------------------------------------------------------------------
# Project
# ---------------------------------------------------------------------------

class UserSummary(BaseModel):
    id: int
    username: str

    model_config = {"from_attributes": True}


class MemberAdd(BaseModel):
    user_id: int
    role: ProjectRole = ProjectRole.VIEWER


class MemberUpdate(BaseModel):
    role: ProjectRole


class MemberOut(BaseModel):
    user_id: int
    username: str
    role: ProjectRole


class ProjectCreate(BaseModel):
    name: str
    description: str = ""
    members: List[MemberAdd] = []  # oluşturan kişi her zaman OWNER olarak eklenir


class ProjectUpdate(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None


class ProjectOut(BaseModel):
    id: int
    name: str
    description: str
    my_role: ProjectRole  # isteği yapan kullanıcının bu projedeki rolü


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
    # En son kaydedilmiş versiyon numarası (hiç yoksa None)
    latest_version: Optional[int] = None
    # Güncel hal en son versiyondan farklı mı (hiç versiyon yoksa True)
    has_draft_changes: bool = True
    # En son versiyonun kayıt zamanı (UTC ISO-8601, yoksa None)
    latest_version_date: Optional[str] = None
    # Güncel halin sözleşme hash'i (sha256 hex) — üretilen koddaki kContract ile aynı
    contract_hash: str = ""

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


# ---------------------------------------------------------------------------
# Versiyonlama
# ---------------------------------------------------------------------------

class InterfaceVersionCreate(BaseModel):
    number: Optional[int] = None   # boşsa son + 1
    note: str = ""


class InterfaceVersionOut(BaseModel):
    id: int
    interface_id: int
    number: int
    contract_hash: str
    note: str
    created_at: datetime
    created_by: Optional[str] = None   # kaydeden kullanıcının adı

    model_config = {"from_attributes": True}

    @field_validator("created_by", mode="before")
    @classmethod
    def _username(cls, v: Any) -> Optional[str]:
        return getattr(v, "username", v)

    @field_serializer("created_at")
    def _utc(self, v: datetime) -> str:
        return _iso_utc(v)


class DiscardAffectedOut(BaseModel):
    id: int
    name: str
    reasons: List[str]


class DiscardPreviewOut(BaseModel):
    # Dönülecek versiyon (son kaydedilen)
    version: int
    has_changes: bool
    # Geri alınacak değişiklikler (versiyon → güncel hal yönünde, kaydet diyaloğundakiyle aynı)
    changes: List["ContractChange"]
    # Tanımı snapshot'taki haline dönecek (ya da yeniden oluşturulacak) ortak tipler
    restored_types: List[str]
    affected_interfaces: List[DiscardAffectedOut]


class VersionCompareOut(BaseModel):
    from_number: Optional[int]   # None → boş sözleşme
    to_number: Optional[int]     # None → güncel (kaydedilmemiş) hal
    changes: List["ContractChange"]


class InterfaceVersionDetail(InterfaceVersionOut):
    contract: Dict[str, Any]


class ContractChange(BaseModel):
    kind: str      # added | removed | changed
    target: str    # interface | component | service | message | type
    name: str
    detail: str = ""


class ContractIssue(BaseModel):
    level: str     # error | warning
    path: str
    message: str


class AffectedInterface(BaseModel):
    id: int
    name: str
    types: List[str]


class InterfaceDraftOut(BaseModel):
    has_changes: bool
    latest_version: Optional[int]
    suggested_number: int
    contract_hash: str
    changes: List[ContractChange]
    issues: List[ContractIssue]
    affected_interfaces: List[AffectedInterface]


class ProjectReleaseCreate(BaseModel):
    name: str
    note: str = ""


class ProjectReleaseUpdate(BaseModel):
    name: Optional[str] = None
    note: Optional[str] = None


class ReleaseEntryOut(BaseModel):
    interface_id: int
    interface_version_id: int
    number: int


class ReleaseEntryIn(BaseModel):
    interface_id: int
    interface_version_id: Optional[int] = None   # None → arayüzü sürümden çıkar


class ReleaseEntriesUpdate(BaseModel):
    entries: List[ReleaseEntryIn]


class ProjectReleaseOut(BaseModel):
    id: int
    project_id: int
    name: str
    note: str
    created_at: datetime
    updated_at: datetime
    entries: List[ReleaseEntryOut]

    @field_serializer("created_at", "updated_at")
    def _utc(self, v: datetime) -> str:
        return _iso_utc(v)
