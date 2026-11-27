import enum
from datetime import datetime, timezone

from sqlalchemy import (
    Boolean, Column, DateTime, Enum, ForeignKey, Integer, String, Text, UniqueConstraint,
    event, func, select,
)
from sqlalchemy.orm import relationship

from app.database import Base


# ---------------------------------------------------------------------------
# Enums
# ---------------------------------------------------------------------------

class ComponentRole(str, enum.Enum):
    SERVER = "SERVER"
    CLIENT = "CLIENT"


class MessageDirection(str, enum.Enum):
    A_TO_B = "A_TO_B"
    B_TO_A = "B_TO_A"


class CustomTypeKind(str, enum.Enum):
    STRUCT    = "STRUCT"
    ENUM      = "ENUM"
    BITFIELD  = "BITFIELD"


class ProjectRole(str, enum.Enum):
    VIEWER = "VIEWER"  # salt okuma (Test Tool'da senaryolar serbest)
    EDITOR = "EDITOR"  # okuma + tasarım düzenleme
    OWNER  = "OWNER"   # ek olarak proje ayarları ve üye yönetimi


class ScenarioKind(str, enum.Enum):
    SYSTEM    = "SYSTEM"     # proje geneli mesaj akışı (Gönderen → Alıcı)
    COMPONENT = "COMPONENT"  # tek bileşenin gözünden IN/OUT adımları


# ---------------------------------------------------------------------------
# User
# ---------------------------------------------------------------------------

class User(Base):
    __tablename__ = "users"

    id            = Column(Integer, primary_key=True, index=True)
    username      = Column(String, unique=True, nullable=False, index=True)
    hashed_password = Column(String, nullable=False)
    is_active     = Column(Boolean, default=True)

    memberships = relationship("ProjectMembership", back_populates="user",
                               cascade="all, delete-orphan")
    api_tokens  = relationship("ApiToken", back_populates="user", cascade="all, delete-orphan")


# ---------------------------------------------------------------------------
# Project
# ---------------------------------------------------------------------------

class Project(Base):
    __tablename__ = "projects"

    id          = Column(Integer, primary_key=True, index=True)
    name        = Column(String, nullable=False)
    description = Column(String, default="")

    memberships  = relationship("ProjectMembership", back_populates="project",
                                cascade="all, delete-orphan")
    components   = relationship("Component",  back_populates="project",
                                cascade="all, delete-orphan")
    interfaces   = relationship("Interface",  back_populates="project",
                                cascade="all, delete-orphan")
    custom_types = relationship("CustomType", back_populates="project",
                                cascade="all, delete-orphan")
    test_scenarios = relationship("TestScenario", back_populates="project",
                                  cascade="all, delete-orphan")
    releases       = relationship("ProjectRelease", back_populates="project",
                                  cascade="all, delete-orphan")


class ProjectMembership(Base):
    __tablename__ = "project_memberships"

    id         = Column(Integer, primary_key=True)
    user_id    = Column(Integer, ForeignKey("users.id"),    nullable=False)
    project_id = Column(Integer, ForeignKey("projects.id"), nullable=False)
    role       = Column(Enum(ProjectRole), nullable=False, default=ProjectRole.OWNER)

    __table_args__ = (UniqueConstraint("user_id", "project_id"),)

    user    = relationship("User",    back_populates="memberships")
    project = relationship("Project", back_populates="memberships")


# ---------------------------------------------------------------------------
# Component
# ---------------------------------------------------------------------------

class Component(Base):
    __tablename__ = "components"

    id         = Column(Integer, primary_key=True, index=True)
    project_id = Column(Integer, ForeignKey("projects.id"), nullable=False)
    name       = Column(String, nullable=False)
    # Her bileşen bir arayüzde SERVER ya da CLIENT olabilir;
    # bileşenin genel rolü yok — rol Interface'e bağlı Service'de tanımlanır.

    project = relationship("Project", back_populates="components")
    owned_scenarios  = relationship("TestScenario", back_populates="component",
                                    cascade="all, delete-orphan")
    scenario_entries = relationship("ComponentScenarioEntry", back_populates="component",
                                    cascade="all, delete-orphan")


# ---------------------------------------------------------------------------
# Interface  (iki bileşen arasındaki tüm servisleri kapsar)
# ---------------------------------------------------------------------------

class Interface(Base):
    __tablename__ = "interfaces"

    id              = Column(Integer, primary_key=True, index=True)
    project_id      = Column(Integer, ForeignKey("projects.id"),    nullable=False)
    component_a_id  = Column(Integer, ForeignKey("components.id"),  nullable=False)
    component_b_id  = Column(Integer, ForeignKey("components.id"),  nullable=False)
    name            = Column(String, nullable=False)

    project     = relationship("Project",   back_populates="interfaces")
    component_a = relationship("Component", foreign_keys=[component_a_id])
    component_b = relationship("Component", foreign_keys=[component_b_id])
    services    = relationship("Service",   back_populates="interface",
                               cascade="all, delete-orphan")
    versions    = relationship("InterfaceVersion", back_populates="interface",
                               cascade="all, delete-orphan",
                               order_by="InterfaceVersion.number")
    release_entries = relationship("ProjectReleaseEntry", back_populates="interface",
                                   cascade="all, delete-orphan")


# ---------------------------------------------------------------------------
# Service  (tek bir port üzerinden haberleşme kanalı)
# ---------------------------------------------------------------------------

class Service(Base):
    __tablename__ = "services"

    id            = Column(Integer, primary_key=True, index=True)
    interface_id  = Column(Integer, ForeignKey("interfaces.id"), nullable=False)
    name          = Column(String, nullable=False)

    interface = relationship("Interface", back_populates="services")
    messages  = relationship("Message",  back_populates="service",
                             cascade="all, delete-orphan",
                             order_by="[Message.order, Message.id]")


# ---------------------------------------------------------------------------
# Message
# ---------------------------------------------------------------------------

class Message(Base):
    __tablename__ = "messages"

    id         = Column(Integer, primary_key=True, index=True)
    service_id = Column(Integer, ForeignKey("services.id"), nullable=False)
    name       = Column(String, nullable=False)
    direction  = Column(Enum(MessageDirection), nullable=False)
    # Servis içindeki görüntüleme / üretim sırası (eşitlikte id)
    order      = Column(Integer, default=0, nullable=False, server_default="0")
    # A_TO_B → server'dan client'a (server_is_a=True ise component_a gönderir)
    # B_TO_A → client'tan server'a

    service    = relationship("Service",   back_populates="messages")
    parameters = relationship("Parameter", back_populates="message",
                              cascade="all, delete-orphan",
                              order_by="Parameter.order")


# ---------------------------------------------------------------------------
# Parameter
# ---------------------------------------------------------------------------

class Parameter(Base):
    __tablename__ = "parameters"

    id              = Column(Integer, primary_key=True, index=True)
    message_id      = Column(Integer, ForeignKey("messages.id"), nullable=False)
    name            = Column(String, nullable=False)
    # Primitive ("float", "uint8", vb.) veya custom type adı — eleman tipi
    type_name       = Column(String, nullable=False)
    order           = Column(Integer, default=0)
    # Koleksiyon tipi: None (skalar) | "list" (std::vector) | "array" (std::array)
    collection_kind = Column(String, nullable=True)
    # "array" ise zorunlu sabit boyut; diğer durumlarda None
    array_size      = Column(Integer, nullable=True)

    message = relationship("Message", back_populates="parameters")


# ---------------------------------------------------------------------------
# CustomType  (struct veya enum)
# ---------------------------------------------------------------------------

class CustomType(Base):
    __tablename__ = "custom_types"

    id         = Column(Integer, primary_key=True, index=True)
    project_id = Column(Integer, ForeignKey("projects.id"), nullable=False)
    name       = Column(String, nullable=False)
    kind       = Column(Enum(CustomTypeKind), nullable=False)
    # Underlying integer type for ENUM (e.g. "uint8", "int16"). NULL means uint8.
    base_type  = Column(String, nullable=True)

    project = relationship("Project", back_populates="custom_types")
    fields  = relationship("TypeField", back_populates="custom_type",
                           cascade="all, delete-orphan",
                           order_by="TypeField.order")


# ---------------------------------------------------------------------------
# TypeField  (struct alanı veya enum değeri)
# ---------------------------------------------------------------------------

class TypeField(Base):
    __tablename__ = "type_fields"

    id             = Column(Integer, primary_key=True, index=True)
    custom_type_id = Column(Integer, ForeignKey("custom_types.id"), nullable=False)
    name           = Column(String, nullable=False)
    # STRUCT için: alan tipi ("float", "uint8_t", vb.)
    # ENUM  için: None (sadece int_value kullanılır)
    type_name      = Column(String, nullable=True)
    # ENUM için tamsayı değer
    int_value      = Column(Integer, nullable=True)
    # STRUCT alanı için varsayılan değer (opsiyonel, C++ literal string)
    default_value   = Column(String, nullable=True)
    order           = Column(Integer, default=0)
    # Koleksiyon tipi: None (skalar) | "list" (std::vector) | "array" (std::array)
    collection_kind = Column(String, nullable=True)
    array_size      = Column(Integer, nullable=True)
    # BITFIELD alanı için bit genişliği (1–64)
    bit_width       = Column(Integer, nullable=True)

    custom_type = relationship("CustomType", back_populates="fields")


# ---------------------------------------------------------------------------
# Test senaryoları
# ---------------------------------------------------------------------------

class TestScenario(Base):
    __tablename__ = "test_scenarios"

    id           = Column(Integer, primary_key=True, index=True)
    project_id   = Column(Integer, ForeignKey("projects.id"), nullable=False)
    kind         = Column(Enum(ScenarioKind), nullable=False)
    # Yalnızca COMPONENT senaryolarında dolu (senaryonun sahibi bileşen)
    component_id = Column(Integer, ForeignKey("components.id"), nullable=True)
    name         = Column(String, nullable=False)
    # Adımların JSON listesi; koşum durumu saklanmaz
    steps        = Column(Text, nullable=False, default="[]")

    project   = relationship("Project",   back_populates="test_scenarios")
    component = relationship("Component", back_populates="owned_scenarios")
    entries   = relationship("ComponentScenarioEntry", back_populates="scenario",
                             cascade="all, delete-orphan")


class ComponentScenarioEntry(Base):
    """Bir bileşen kartındaki senaryo listesi: kendi senaryoları + bağlı sistem senaryoları."""
    __tablename__ = "component_scenario_entries"

    id           = Column(Integer, primary_key=True, index=True)
    component_id = Column(Integer, ForeignKey("components.id"), nullable=False)
    scenario_id  = Column(Integer, ForeignKey("test_scenarios.id"), nullable=False)
    order        = Column(Integer, nullable=False, default=0)

    __table_args__ = (UniqueConstraint("component_id", "scenario_id"),)

    component = relationship("Component",    back_populates="scenario_entries")
    scenario  = relationship("TestScenario", back_populates="entries")


# ---------------------------------------------------------------------------
# Versiyonlama
# ---------------------------------------------------------------------------

def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class InterfaceVersion(Base):
    """Bir arayüzün kaydedilmiş (dondurulmuş) sözleşmesi."""
    __tablename__ = "interface_versions"

    id            = Column(Integer, primary_key=True, index=True)
    interface_id  = Column(Integer, ForeignKey("interfaces.id"), nullable=False, index=True)
    number        = Column(Integer, nullable=False)
    # build_contract() çıktısı (kanonik JSON)
    contract      = Column(Text, nullable=False)
    contract_hash = Column(String, nullable=False)
    note          = Column(String, nullable=False, default="")
    created_at    = Column(DateTime(timezone=True), nullable=False, default=_utcnow)
    created_by_id = Column(Integer, ForeignKey("users.id"), nullable=True)

    __table_args__ = (UniqueConstraint("interface_id", "number"),)

    interface  = relationship("Interface", back_populates="versions")
    created_by = relationship("User")
    release_entries = relationship("ProjectReleaseEntry", back_populates="interface_version",
                                   cascade="all, delete-orphan")


class ProjectRelease(Base):
    """Kullanıcının adlandırdığı proje sürümü: her arayüz için seçilmiş bir versiyon."""
    __tablename__ = "project_releases"

    id         = Column(Integer, primary_key=True, index=True)
    project_id = Column(Integer, ForeignKey("projects.id"), nullable=False, index=True)
    name       = Column(String, nullable=False)
    note       = Column(String, nullable=False, default="")
    created_at = Column(DateTime(timezone=True), nullable=False, default=_utcnow)
    updated_at = Column(DateTime(timezone=True), nullable=False, default=_utcnow, onupdate=_utcnow)

    __table_args__ = (UniqueConstraint("project_id", "name"),)

    project = relationship("Project", back_populates="releases")
    entries = relationship("ProjectReleaseEntry", back_populates="release",
                           cascade="all, delete-orphan")


class ProjectReleaseEntry(Base):
    __tablename__ = "project_release_entries"

    id                   = Column(Integer, primary_key=True, index=True)
    release_id           = Column(Integer, ForeignKey("project_releases.id"), nullable=False, index=True)
    interface_id         = Column(Integer, ForeignKey("interfaces.id"), nullable=False)
    interface_version_id = Column(Integer, ForeignKey("interface_versions.id"), nullable=False)

    __table_args__ = (UniqueConstraint("release_id", "interface_id"),)

    release           = relationship("ProjectRelease", back_populates="entries")
    interface         = relationship("Interface", back_populates="release_entries")
    interface_version = relationship("InterfaceVersion", back_populates="release_entries")


# ---------------------------------------------------------------------------
# Kişisel erişim token'ları (MCP sunucusu / betikler)
# ---------------------------------------------------------------------------

class ApiToken(Base):
    """Uzun ömürlü Bearer token. Düz değer yalnızca oluştururken döner; burada sha256'sı durur."""
    __tablename__ = "api_tokens"

    id           = Column(Integer, primary_key=True, index=True)
    user_id      = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    name         = Column(String, nullable=False)
    prefix       = Column(String, nullable=False)   # listede tanımak için ilk karakterler
    token_hash   = Column(String, nullable=False, unique=True, index=True)
    read_only    = Column(Boolean, nullable=False, default=False)
    created_at   = Column(DateTime(timezone=True), nullable=False, default=_utcnow)
    last_used_at = Column(DateTime(timezone=True), nullable=True)

    user = relationship("User", back_populates="api_tokens")


# ---------------------------------------------------------------------------
# Mesaj ID'leri tekrar kullanılmaz
# ---------------------------------------------------------------------------
# Mesaj ID'si wire'daki msg_type'tır ve snapshot'larda saklanır. SQLite (AUTOINCREMENT
# olmadan) en büyük ID silinince onu yeniden verebilir; bu sayaç bunu engeller.

class IdCounter(Base):
    __tablename__ = "id_counters"

    name  = Column(String, primary_key=True)
    value = Column(Integer, nullable=False, default=0)


@event.listens_for(Message, "before_insert")
def _assign_message_id(mapper, connection, target):  # noqa: ARG001
    if target.id is not None:
        return
    used = connection.execute(
        select(IdCounter.value).where(IdCounter.name == "messages")
    ).scalar()
    current_max = connection.execute(select(func.max(Message.id))).scalar() or 0
    new_id = max(used or 0, current_max) + 1
    target.id = new_id
    if used is None:
        connection.execute(IdCounter.__table__.insert().values(name="messages", value=new_id))
    else:
        connection.execute(
            IdCounter.__table__.update().where(IdCounter.name == "messages").values(value=new_id)
        )
