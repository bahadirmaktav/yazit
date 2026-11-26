"""
Kod üretim motoru.

Bir bileşen için:
  - Types.hpp             (proje genelinde custom tipler)
  - {Server}_{Client}_{Service}.hpp/.cpp   (servis sınıfı)
  - I{Server}_{Client}_{Service}Handler.hpp (handler interface)
  - CMakeLists.txt
  - example.cpp
"""

from __future__ import annotations

import io
import zipfile
from dataclasses import dataclass, field
from typing import Dict, List, Optional

from jinja2 import Environment, StrictUndefined

from app.models.models import (
    Component, CustomType, CustomTypeKind, Interface,
    Message, MessageDirection, Parameter, Project, Service,
)

# ---------------------------------------------------------------------------
# BITFIELD hesaplama yardımcıları
# ---------------------------------------------------------------------------

@dataclass
class BitfieldFieldInfo:
    name: str
    name_cap: str    # setter için baş harfi büyük
    bit_width: int
    offset: int      # bit başlangıç konumu (sırayla hesaplanır)
    mask: int        # (1 << bit_width) - 1
    base_cpp: str    # "uint8_t", "uint32_t", …
    ret_type: str    # 1-bit → "bool", diğer → base_cpp


# ---------------------------------------------------------------------------
# Generic → C++ tip eşlemesi
# ---------------------------------------------------------------------------

_GENERIC_TO_CPP: Dict[str, str] = {
    "uint8":  "uint8_t",
    "uint16": "uint16_t",
    "uint32": "uint32_t",
    "uint64": "uint64_t",
    "int8":   "int8_t",
    "int16":  "int16_t",
    "int32":  "int32_t",
    "int64":  "int64_t",
    "float":  "float",
    "double": "double",
    "bool":   "bool",
    "string": "std::string",
}


PRIMITIVES = set(_GENERIC_TO_CPP.keys())


def to_cpp(name: str) -> str:
    """Generic tip adını C++ tipine dönüştürür; custom tipler olduğu gibi kalır."""
    return _GENERIC_TO_CPP.get(name, name)


def is_primitive(type_name: str) -> bool:
    return type_name in PRIMITIVES


def cpp_param(p: Parameter) -> str:
    """Fonksiyon parametresi olarak C++ string üretir."""
    if p.collection_kind == "list":
        return f"const std::vector<{to_cpp(p.type_name)}>& {p.name}"
    if p.collection_kind == "array":
        return f"const std::array<{to_cpp(p.type_name)}, {p.array_size}>& {p.name}"
    cpp_t = to_cpp(p.type_name)
    if cpp_t == "std::string":
        return f"const std::string& {p.name}"
    if is_primitive(p.type_name):
        return f"{cpp_t} {p.name}"
    return f"const {p.type_name}& {p.name}"


def _scalar_serialize(
    type_name: str,
    var_name: str,
    custom_type_kinds: Dict[str, str],
    custom_type_bases: Dict[str, str],
) -> str:
    """Tek bir skalar değeri payload'a serialize eden satır."""
    t = type_name
    n = var_name
    if t == "bool":
        return f"payload.push_back({n} ? 1 : 0);"
    if t == "string":
        return (
            f"{{\n"
            f"    write_be(payload, static_cast<uint32_t>({n}.size()));\n"
            f"    payload.insert(payload.end(), {n}.begin(), {n}.end());\n"
            f"}}"
        )
    kind = custom_type_kinds.get(t)
    if kind == "ENUM":
        base = custom_type_bases.get(t, "uint8_t")
        return f"write_be(payload, static_cast<{base}>({n}));"
    return f"write_be(payload, {n});"


def serialize_expr(
    p: Parameter,
    custom_type_kinds: Dict[str, str] = {},
    custom_type_bases: Dict[str, str] = {},
) -> str:
    """Parametreyi payload'a serialize eden kod satırları."""
    if p.collection_kind == "list":
        elem_ser = _scalar_serialize(p.type_name, "elem", custom_type_kinds, custom_type_bases)
        return (
            f"write_be(payload, static_cast<uint32_t>({p.name}.size()));\n"
            f"    for (const auto& elem : {p.name}) {{ {elem_ser} }}"
        )
    if p.collection_kind == "array":
        elem_ser = _scalar_serialize(p.type_name, "elem", custom_type_kinds, custom_type_bases)
        return f"for (const auto& elem : {p.name}) {{ {elem_ser} }}"
    return _scalar_serialize(p.type_name, p.name, custom_type_kinds, custom_type_bases)


def _scalar_deserialize_decl(
    type_name: str,
    offset_var: str,
    custom_type_kinds: Dict[str, str],
    custom_type_bases: Dict[str, str],
) -> str:
    """'elem' değişkenini tanımlayıp payload'dan okuyan satır (list döngüleri için)."""
    t = type_name
    cpp_t = to_cpp(t)
    ov = offset_var
    if t == "bool":
        return f"bool elem = data[{ov}++] != 0;"
    if t == "string":
        return (
            f"uint32_t _elem_len = read_be<uint32_t>(data, {ov}); {ov} += sizeof(uint32_t);\n"
            f"        std::string elem(data.begin() + {ov}, data.begin() + {ov} + _elem_len);\n"
            f"        {ov} += _elem_len;"
        )
    kind = custom_type_kinds.get(t)
    if kind in ("STRUCT", "BITFIELD"):
        return f"{cpp_t} elem = read_{cpp_t}(data, {ov});"
    if kind == "ENUM":
        base = custom_type_bases.get(t, "uint8_t")
        return f"{cpp_t} elem = static_cast<{cpp_t}>(read_be<{base}>(data, {ov})); {ov} += sizeof({base});"
    return f"{cpp_t} elem = read_be<{cpp_t}>(data, {ov}); {ov} += sizeof({cpp_t});"


def _scalar_deserialize_assign(
    type_name: str,
    offset_var: str,
    custom_type_kinds: Dict[str, str],
    custom_type_bases: Dict[str, str],
) -> str:
    """Mevcut 'elem' değişkenine payload'dan değer atayan satır (array döngüleri için)."""
    t = type_name
    cpp_t = to_cpp(t)
    ov = offset_var
    if t == "bool":
        return f"elem = data[{ov}++] != 0;"
    if t == "string":
        return (
            f"{{ uint32_t _elen = read_be<uint32_t>(data, {ov}); {ov} += 4;\n"
            f"          elem.assign(data.begin() + {ov}, data.begin() + {ov} + _elen); {ov} += _elen; }}"
        )
    kind = custom_type_kinds.get(t)
    if kind in ("STRUCT", "BITFIELD"):
        return f"elem = read_{cpp_t}(data, {ov});"
    if kind == "ENUM":
        base = custom_type_bases.get(t, "uint8_t")
        return f"elem = static_cast<{cpp_t}>(read_be<{base}>(data, {ov})); {ov} += sizeof({base});"
    return f"elem = read_be<{cpp_t}>(data, {ov}); {ov} += sizeof({cpp_t});"


def deserialize_expr(
    p: Parameter,
    custom_type_kinds: Dict[str, str] = {},
    custom_type_bases: Dict[str, str] = {},
    offset_var: str = "_off",
) -> str:
    """Payload'dan parametreyi deserialize eden kod satırları."""
    t = p.type_name
    cpp_t = to_cpp(t)
    n = p.name
    ov = offset_var

    if p.collection_kind == "list":
        elem_decl = _scalar_deserialize_decl(t, ov, custom_type_kinds, custom_type_bases)
        return (
            f"uint32_t _{n}_size = read_be<uint32_t>(data, {ov}); {ov} += sizeof(uint32_t);\n"
            f"    std::vector<{cpp_t}> {n}; {n}.reserve(_{n}_size);\n"
            f"    for (uint32_t _i = 0; _i < _{n}_size; ++_i) {{\n"
            f"        {elem_decl}\n"
            f"        {n}.push_back(elem);\n"
            f"    }}"
        )
    if p.collection_kind == "array":
        elem_assign = _scalar_deserialize_assign(t, ov, custom_type_kinds, custom_type_bases)
        return (
            f"std::array<{cpp_t}, {p.array_size}> {n};\n"
            f"    for (auto& elem : {n}) {{ {elem_assign} }}"
        )

    if t == "bool":
        return f"bool {n} = data[{ov}++] != 0;"
    if t == "string":
        return (
            f"uint32_t _{n}_len = read_be<uint32_t>(data, {ov}); {ov} += sizeof(uint32_t);\n"
            f"std::string {n}(data.begin() + {ov}, data.begin() + {ov} + _{n}_len);\n"
            f"{ov} += _{n}_len;"
        )
    kind = custom_type_kinds.get(t)
    if kind in ("STRUCT", "BITFIELD"):
        return f"{cpp_t} {n} = read_{cpp_t}(data, {ov});"
    if kind == "ENUM":
        base = custom_type_bases.get(t, "uint8_t")
        return (
            f"{cpp_t} {n} = static_cast<{cpp_t}>(read_be<{base}>(data, {ov}));\n"
            f"    {ov} += sizeof({base});"
        )
    return (
        f"{cpp_t} {n} = read_be<{cpp_t}>(data, {ov});\n"
        f"    {ov} += sizeof({cpp_t});"
    )


# ---------------------------------------------------------------------------
# Jinja2 environment
# ---------------------------------------------------------------------------

_env = Environment(undefined=StrictUndefined, trim_blocks=True, lstrip_blocks=True)
_env.filters["cpp_param"]        = lambda p: cpp_param(p)
_env.filters["serialize_expr"]   = lambda p: serialize_expr(p)    # overridden per-render in _build_file_dict
_env.filters["deserialize_expr"] = lambda p: deserialize_expr(p)  # overridden per-render in _build_file_dict
_env.filters["is_primitive"]     = lambda t: is_primitive(t)
_env.filters["to_cpp"]           = lambda t: to_cpp(t)


# ---------------------------------------------------------------------------
# Template: Types.hpp
# ---------------------------------------------------------------------------

_TYPES_HPP = """\
#pragma once

#include <cstdint>
#include <string>
#include <vector>
#include "Serializer.hpp"

{% for ct in custom_types %}
{% if ct.kind.value == "STRUCT" %}
#pragma pack(push, 1)
struct {{ ct.name }} {
    {% for f in ct.fields %}
    {{ f.type_name | to_cpp }} {{ f.name }}{% if f.default_value %} = {{ f.default_value }}{% endif %};
    {% endfor %}
};
#pragma pack(pop)

inline void write_be(std::vector<uint8_t>& v, const {{ ct.name }}& s)
{
    {% for f in ct.fields %}
    {% set f_kind = custom_type_kinds.get(f.type_name, '') %}
    {% if f_kind == 'ENUM' %}
    {% set f_base = custom_type_bases.get(f.type_name, 'uint8_t') %}
    write_be(v, static_cast<{{ f_base }}>(s.{{ f.name }}));
    {% else %}
    write_be(v, s.{{ f.name }});
    {% endif %}
    {% endfor %}
}

inline {{ ct.name }} read_{{ ct.name }}(const std::vector<uint8_t>& data, size_t& off)
{
    {{ ct.name }} s{};
    {% for f in ct.fields %}
    {% set f_kind = custom_type_kinds.get(f.type_name, '') %}
    {% if f_kind == 'STRUCT' or f_kind == 'BITFIELD' %}
    s.{{ f.name }} = read_{{ f.type_name | to_cpp }}(data, off);
    {% elif f_kind == 'ENUM' %}
    {% set f_base = custom_type_bases.get(f.type_name, 'uint8_t') %}
    s.{{ f.name }} = static_cast<{{ f.type_name | to_cpp }}>(read_be<{{ f_base }}>(data, off)); off += sizeof({{ f_base }});
    {% else %}
    s.{{ f.name }} = read_be<{{ f.type_name | to_cpp }}>(data, off); off += sizeof({{ f.type_name | to_cpp }});
    {% endif %}
    {% endfor %}
    return s;
}

{% elif ct.kind.value == "ENUM" %}
enum class {{ ct.name }} : {{ (ct.base_type or 'uint8') | to_cpp }} {
    {% for f in ct.fields %}
    {{ f.name }} = {{ f.int_value }}{% if not loop.last %},{% endif %}

    {% endfor %}
};
{% elif ct.kind.value == "BITFIELD" %}
{% set bfinfos = bitfield_infos_map[ct.id] %}
{% set base_cpp = (ct.base_type or 'uint8') | to_cpp %}
struct {{ ct.name }} {
    {{ base_cpp }} raw = 0;
    {% for f in bfinfos %}

    {% if f.ret_type == "bool" %}
    bool {{ f.name }}() const noexcept { return static_cast<bool>((raw >> {{ f.offset }}) & 1u); }
    void set{{ f.name_cap }}(bool v) noexcept { raw = static_cast<{{ base_cpp }}>((raw & ~({{ base_cpp }}(1u) << {{ f.offset }})) | ({{ base_cpp }}(v) << {{ f.offset }})); }
    {% else %}
    {{ base_cpp }} {{ f.name }}() const noexcept { return static_cast<{{ base_cpp }}>((raw >> {{ f.offset }}) & {{ base_cpp }}({{ f.mask }}u)); }
    void set{{ f.name_cap }}({{ base_cpp }} v) noexcept { raw = static_cast<{{ base_cpp }}>((raw & ~({{ base_cpp }}({{ f.mask }}u) << {{ f.offset }})) | ((v & {{ base_cpp }}({{ f.mask }}u)) << {{ f.offset }})); }
    {% endif %}
    {% endfor %}
};

inline void write_be(std::vector<uint8_t>& v, const {{ ct.name }}& bf)
{
    write_be(v, bf.raw);
}

inline {{ ct.name }} read_{{ ct.name }}(const std::vector<uint8_t>& data, size_t& off)
{
    {{ ct.name }} bf;
    bf.raw = read_be<{{ base_cpp }}>(data, off); off += sizeof({{ base_cpp }});
    return bf;
}

{% endif %}
{% endfor %}
"""

# ---------------------------------------------------------------------------
# Template: I{Local}_{Remote}_{Service}Sender.hpp
# ---------------------------------------------------------------------------

_SENDER_HPP = """\
#pragma once
{% if has_custom_types %}
#include "Types.hpp"
{% endif %}
#include <array>
#include <cstdint>
#include <string>
#include <vector>

// Pure virtual interface for messages sent to the remote side.
// Mock this interface in unit tests to verify outgoing messages with EXPECT_CALL.
class I{{ class_name }}Sender {
public:
    virtual ~I{{ class_name }}Sender() = default;

    // Outgoing message interface
    {% for msg in outgoing_messages %}
    virtual void send{{ msg.name }}({{ msg.params | join(", ") }}) = 0;
    {% endfor %}
};
"""

# ---------------------------------------------------------------------------
# Template: I{Local}_{Remote}_{Service}Receiver.hpp
# ---------------------------------------------------------------------------

_HANDLER_HPP = """\
#pragma once
{% if has_custom_types %}
#include "Types.hpp"
{% endif %}
#include <array>
#include <cstdint>
#include <string>
#include <vector>

// Implement this interface to handle messages received from the remote side.
class I{{ class_name }}Receiver {
public:
    virtual ~I{{ class_name }}Receiver() = default;

    // Incoming message callbacks — called from the receive thread
    {% for msg in incoming_messages %}
    virtual void on{{ msg.name }}({{ msg.params | join(", ") }}) = 0;
    {% endfor %}
};
"""

# ---------------------------------------------------------------------------
# Template: {Server}_{Client}_{Service}.hpp
# ---------------------------------------------------------------------------

_SERVICE_HPP = """\
#pragma once

#include "I{{ class_name }}Sender.hpp"
#include "I{{ class_name }}Receiver.hpp"
#include <idl/IChannel.hpp>
#include <array>
#include <cstdint>
#include <cstring>
#include <memory>
#include <string>
#include <vector>

class {{ class_name }} : public I{{ class_name }}Sender {
public:
    {{ class_name }}(std::shared_ptr<idl::IChannel> channel,
                     I{{ class_name }}Receiver& receiver);

    // Outgoing messages — call these to send data to the remote side
    {% for msg in outgoing_messages %}
    void send{{ msg.name }}({{ msg.params | join(", ") }}) override;
    {% endfor %}

private:
    void handleRawMessage_(uint16_t msg_type, const std::vector<uint8_t>& data);

    std::shared_ptr<idl::IChannel> channel_;
    I{{ class_name }}Receiver& receiver_;

    // Message type identifiers used in the framing header
    {% for msg in all_messages %}
    static constexpr uint16_t k{{ msg.name }}Id = {{ msg.id }};
    {% endfor %}
};
"""

# ---------------------------------------------------------------------------
# Template: Serializer.hpp
# ---------------------------------------------------------------------------

_SERIALIZER_HPP = """\
#pragma once

#include <array>
#include <cstdint>
#include <cstring>
#include <type_traits>
#include <vector>

// Wire format serialization helpers.
// All values are encoded big-endian on the wire; these functions work correctly
// on both little-endian and big-endian hosts.

template <typename T>
inline void write_be(std::vector<uint8_t>& v, T val)
{
    if constexpr (std::is_floating_point_v<T>) {
        using U = std::conditional_t<sizeof(T) == 4, uint32_t, uint64_t>;
        U bits;
        std::memcpy(&bits, &val, sizeof(U));
        write_be(v, bits);
    } else {
        using U = std::make_unsigned_t<T>;
        U uval = static_cast<U>(val);
        for (int i = static_cast<int>(sizeof(T)) - 1; i >= 0; --i)
            v.push_back(static_cast<uint8_t>((uval >> (i * 8)) & 0xFF));
    }
}

template <typename T>
inline T read_be(const std::vector<uint8_t>& data, size_t off)
{
    if constexpr (std::is_floating_point_v<T>) {
        using U = std::conditional_t<sizeof(T) == 4, uint32_t, uint64_t>;
        U bits = read_be<U>(data, off);
        T result;
        std::memcpy(&result, &bits, sizeof(T));
        return result;
    } else {
        using U = std::make_unsigned_t<T>;
        U val = 0;
        for (size_t i = 0; i < sizeof(T); ++i)
            val |= static_cast<U>(data[off + i]) << ((sizeof(T) - 1 - i) * 8);
        return static_cast<T>(val);
    }
}
"""

# ---------------------------------------------------------------------------
# Template: {Server}_{Client}_{Service}.cpp
# ---------------------------------------------------------------------------

_SERVICE_CPP = """\
#include "{{ class_name }}.hpp"
#include "Serializer.hpp"

#include <stdexcept>

// ---------------------------------------------------------------------------

{{ class_name }}::{{ class_name }}(
    std::shared_ptr<idl::IChannel> channel,
    I{{ class_name }}Receiver& receiver)
    : channel_(std::move(channel))
    , receiver_(receiver)
{
    channel_->setMessageHandler(
        [this](uint16_t t, const std::vector<uint8_t>& d) {
            handleRawMessage_(t, d);
        });
}

// --- Outgoing messages ---

{% for msg in outgoing_messages %}
void {{ class_name }}::send{{ msg.name }}({{ msg.params | join(", ") }})
{
    std::vector<uint8_t> payload;
    {% for p in msg.raw_params %}
    {{ p | serialize_expr }}
    {% endfor %}
    channel_->send(k{{ msg.name }}Id, payload);
}

{% endfor %}
// --- Incoming message dispatch ---

void {{ class_name }}::handleRawMessage_(uint16_t msg_type, const std::vector<uint8_t>& data)
{
    size_t _off = 0;
    switch (msg_type) {
    {% for msg in incoming_messages %}
    case k{{ msg.name }}Id: {
        {% for p in msg.raw_params %}
        {{ p | deserialize_expr }}
        {% endfor %}
        receiver_.on{{ msg.name }}({{ msg.raw_params | map(attribute='name') | join(", ") }});
        break;
    }
    {% endfor %}
    default:
        break;
    }
}
"""

# ---------------------------------------------------------------------------
# Template: CMakeLists.txt
# ---------------------------------------------------------------------------

_CMAKE = """\
cmake_minimum_required(VERSION 3.16)
project({{ component_name }}_generated VERSION 1.0.0 LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

# idl-comm kütüphanesinin yolunu ayarla
if(NOT DEFINED IDL_COMM_DIR)
    set(IDL_COMM_DIR "" CACHE PATH "Path to idl comm-lib root")
endif()

add_subdirectory(${IDL_COMM_DIR} idl-comm-build)

add_library({{ component_name }}_iface STATIC
    {% for svc in services %}
    {{ svc.class_name }}.cpp
    {% endfor %}
)

target_include_directories({{ component_name }}_iface PUBLIC
    ${CMAKE_CURRENT_SOURCE_DIR}
)

target_link_libraries({{ component_name }}_iface PUBLIC idl-comm)

# Örnek uygulama
add_executable({{ component_name }}_example example.cpp)
target_link_libraries({{ component_name }}_example PRIVATE {{ component_name }}_iface)
"""

# ---------------------------------------------------------------------------
# Template: example.cpp
# ---------------------------------------------------------------------------

_EXAMPLE_CPP = """\
// Auto-generated for {{ component_name }}.
// Create a channel and pass it to the service objects.

// Google Mock usage example (requires googletest + googlemock):
// ---
{% for svc in services %}
// #include "I{{ svc.class_name }}Sender.hpp"
// class Mock{{ svc.class_name }} : public I{{ svc.class_name }}Sender {
// public:
//     {% for msg in svc.outgoing_messages %}
//     MOCK_METHOD(void, send{{ msg.name }}, ({{ msg.params | join(", ") }}), (override));
//     {% endfor %}
// };
{% endfor %}
// ---

#include <idl/TcpClientChannel.hpp>
#include <idl/TcpServerChannel.hpp>
{% for svc in services %}
#include "{{ svc.class_name }}.hpp"
{% endfor %}
{% if has_custom_types %}
#include "Types.hpp"
{% endif %}

#include <iostream>
#include <memory>

{% for svc in services %}
class My{{ svc.class_name }}Receiver : public I{{ svc.class_name }}Receiver {
public:
    {% for msg in svc.incoming_messages %}
    void on{{ msg.name }}({{ msg.params | join(", ") }}) override {
        std::cout << "Received {{ msg.name }}\\n";
    }
    {% endfor %}
};
{% endfor %}

int main()
{
    // TODO: replace with your actual channel setup.
    // Client side example:
    //   auto channel = std::make_shared<idl::TcpClientChannel>("127.0.0.1", PORT);
    //   channel->setReconnectInterval(std::chrono::seconds(2));
    //
    // Server side example:
    //   auto channel = std::make_shared<idl::TcpServerChannel>(PORT);

    std::shared_ptr<idl::IChannel> channel; // replace with TcpClientChannel or TcpServerChannel

    {% for svc in services %}
    My{{ svc.class_name }}Receiver receiver_{{ loop.index }};
    {{ svc.class_name }} svc_{{ loop.index }}(channel, receiver_{{ loop.index }});
    // channel->open();
    {% for msg in svc.outgoing_messages %}
    // svc_{{ loop.index }}.send{{ msg.name }}(/* args */);
    {% endfor %}
    {% endfor %}

    return 0;
}
"""


# ---------------------------------------------------------------------------
# Veri sınıfları
# ---------------------------------------------------------------------------

@dataclass
class MsgInfo:
    name: str
    id: int
    params: List[str]       # cpp_param string listesi
    raw_params: List[Parameter]


@dataclass
class SvcInfo:
    class_name: str
    outgoing_messages: List[MsgInfo]
    incoming_messages: List[MsgInfo]

    @property
    def all_messages(self) -> List[MsgInfo]:
        return self.outgoing_messages + self.incoming_messages


# ---------------------------------------------------------------------------
# Ana üretim fonksiyonu
# ---------------------------------------------------------------------------

def _build_file_dict(
    component: Component,
    project: Project,
    interfaces: List[Interface],
    custom_types: List[CustomType],
) -> Dict[str, str]:
    services_info: List[SvcInfo] = []

    for iface in interfaces:
        comp_a = iface.component_a
        comp_b = iface.component_b
        this_is_a = (component.id == comp_a.id)

        for svc in iface.services:
            local_comp  = comp_a if this_is_a else comp_b
            remote_comp = comp_b if this_is_a else comp_a
            class_name  = f"{local_comp.name}_{remote_comp.name}_{svc.name}"

            outgoing: List[MsgInfo] = []
            incoming: List[MsgInfo] = []

            for msg in svc.messages:
                a_sends = (msg.direction == MessageDirection.A_TO_B)
                this_sends = (this_is_a == a_sends)

                info = MsgInfo(
                    name=msg.name,
                    id=msg.id,
                    params=[cpp_param(p) for p in msg.parameters],
                    raw_params=list(msg.parameters),
                )
                if this_sends:
                    outgoing.append(info)
                else:
                    incoming.append(info)

            services_info.append(SvcInfo(
                class_name=class_name,
                outgoing_messages=outgoing,
                incoming_messages=incoming,
            ))

    # Insertion order (id ascending) guarantees dependency-safe declaration order.
    custom_types = sorted(custom_types, key=lambda ct: ct.id)

    has_custom_types = bool(custom_types)
    prefix = component.name
    files: Dict[str, str] = {}

    custom_type_kinds = {ct.name: ct.kind.value for ct in custom_types}
    custom_type_bases = {ct.name: to_cpp(ct.base_type or "uint8") for ct in custom_types}
    _env.filters["serialize_expr"]   = lambda p: serialize_expr(p, custom_type_kinds, custom_type_bases)
    _env.filters["deserialize_expr"] = lambda p: deserialize_expr(p, custom_type_kinds, custom_type_bases)

    # BITFIELD tiplerindeki alanlar için bit offset ve mask hesapla
    bitfield_infos_map: Dict[int, List[BitfieldFieldInfo]] = {}
    for ct in custom_types:
        if ct.kind.value == "BITFIELD":
            cpp_base = to_cpp(ct.base_type or "uint8")
            offset = 0
            infos: List[BitfieldFieldInfo] = []
            for f in sorted(ct.fields, key=lambda x: x.order):
                bw = f.bit_width or 1
                mask = (1 << bw) - 1
                name = f.name
                infos.append(BitfieldFieldInfo(
                    name=name,
                    name_cap=name[0].upper() + name[1:] if name else name,
                    bit_width=bw,
                    offset=offset,
                    mask=mask,
                    base_cpp=cpp_base,
                    ret_type="bool" if bw == 1 else cpp_base,
                ))
                offset += bw
            bitfield_infos_map[ct.id] = infos

    files[f"{prefix}/Serializer.hpp"] = _SERIALIZER_HPP

    if has_custom_types:
        files[f"{prefix}/Types.hpp"] = _env.from_string(_TYPES_HPP).render(
            custom_types=custom_types,
            custom_type_kinds=custom_type_kinds,
            custom_type_bases=custom_type_bases,
            bitfield_infos_map=bitfield_infos_map,
        )

    for svc in services_info:
        ctx = dict(
            class_name=svc.class_name,
            has_custom_types=has_custom_types,
            outgoing_messages=svc.outgoing_messages,
            incoming_messages=svc.incoming_messages,
            all_messages=svc.all_messages,
        )
        files[f"{prefix}/I{svc.class_name}Sender.hpp"]  = _env.from_string(_SENDER_HPP).render(**ctx)
        files[f"{prefix}/I{svc.class_name}Receiver.hpp"] = _env.from_string(_HANDLER_HPP).render(**ctx)
        files[f"{prefix}/{svc.class_name}.hpp"] = _env.from_string(_SERVICE_HPP).render(**ctx)
        files[f"{prefix}/{svc.class_name}.cpp"] = _env.from_string(_SERVICE_CPP).render(**ctx)

    files[f"{prefix}/CMakeLists.txt"] = _env.from_string(_CMAKE).render(
        component_name=component.name,
        services=services_info,
    )
    files[f"{prefix}/example.cpp"] = _env.from_string(_EXAMPLE_CPP).render(
        component_name=component.name,
        services=services_info,
        has_custom_types=has_custom_types,
    )

    return files


def generate_zip(
    component: Component,
    project: Project,
    interfaces: List[Interface],
    custom_types: List[CustomType],
) -> bytes:
    files = _build_file_dict(component, project, interfaces, custom_types)
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for path, content in files.items():
            zf.writestr(path, content)
    return buf.getvalue()


def generate_preview(
    component: Component,
    project: Project,
    interfaces: List[Interface],
    custom_types: List[CustomType],
) -> List[Dict[str, str]]:
    files = _build_file_dict(component, project, interfaces, custom_types)
    return [{"name": path, "content": content} for path, content in files.items()]
