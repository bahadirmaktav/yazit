import enum

from sqlalchemy import (
    Boolean, Column, Enum, ForeignKey, Integer, String, Text, UniqueConstraint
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


class ProjectMembership(Base):
    __tablename__ = "project_memberships"

    id         = Column(Integer, primary_key=True)
    user_id    = Column(Integer, ForeignKey("users.id"),    nullable=False)
    project_id = Column(Integer, ForeignKey("projects.id"), nullable=False)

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
