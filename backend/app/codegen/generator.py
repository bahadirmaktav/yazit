"""
Kod üretim motoru.

Girdi, bileşenin arayüzlerinin sözleşmeleridir (InterfaceSource; güncel halden ya da
bir proje sürümündeki versiyon snapshot'larından). Bir bileşen için:
  - Serializer.hpp, Handshake.hpp (sözleşme el sıkışması)
  - Types.hpp             (arayüzlerin kullandığı custom tipler)
  - {Local}_{Remote}_{Service}.hpp/.cpp     (servis sınıfı + versiyon sabitleri)
  - I{Local}_{Remote}_{Service}Sender/Receiver.hpp
  - CMakeLists.txt, example.cpp, yazit-versions.json
"""

from __future__ import annotations

import io
import json
import zipfile
from dataclasses import dataclass
from types import SimpleNamespace
from typing import Any, Dict, List, Optional

from jinja2 import Environment, StrictUndefined

from app.models.models import CustomTypeKind, MessageDirection
from app.versioning.contract import canonical_json

# Parametre ve tip alanları sözleşmeden kurulan SimpleNamespace nesneleridir
# (Parameter/TypeField ile aynı öznitelik adları).
Parameter = Any
TypeField = Any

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


def value_cpp_type(type_name: str, collection_kind: Optional[str], array_size: Optional[int]) -> str:
    """Bir parametrenin/struct alanının tam C++ tipi (koleksiyon dahil)."""
    t = to_cpp(type_name)
    if collection_kind == "list":
        return f"std::vector<{t}>"
    if collection_kind == "array":
        return f"std::array<{t}, {array_size}>"
    return t


def cpp_param(p: Parameter) -> str:
    """Fonksiyon parametresi olarak C++ string üretir."""
    full = value_cpp_type(p.type_name, p.collection_kind, p.array_size)
    if p.collection_kind is None and is_primitive(p.type_name) and p.type_name != "string":
        return f"{full} {p.name}"
    return f"const {full}& {p.name}"


def _join(lines: List[str], indent: int) -> str:
    """Çok satırlı çıktıyı, şablondaki ilk satırın girintisine hizalar."""
    return ("\n" + " " * indent).join(lines)


# --- Serialize ---------------------------------------------------------------

def _write_scalar(
    type_name: str,
    value: str,
    buf: str,
    custom_type_kinds: Dict[str, str],
    custom_type_bases: Dict[str, str],
) -> str:
    """Tek bir skalar değeri buffer'a yazan satır."""
    if type_name == "bool":
        return f"write_bool({buf}, {value});"
    if type_name == "string":
        return f"write_string({buf}, {value});"
    if custom_type_kinds.get(type_name) == "ENUM":
        base = custom_type_bases.get(type_name, "uint8_t")
        return f"write_be({buf}, static_cast<{base}>({value}));"
    # Primitifler + struct/bitfield (Types.hpp'deki write_be overload'ları)
    return f"write_be({buf}, {value});"


def _write_lines(
    type_name: str,
    collection_kind: Optional[str],
    value: str,
    buf: str,
    custom_type_kinds: Dict[str, str],
    custom_type_bases: Dict[str, str],
) -> List[str]:
    """Skalar / list / array bir değeri buffer'a yazan satırlar."""
    if collection_kind in ("list", "array"):
        elem = _write_scalar(type_name, "_e", buf, custom_type_kinds, custom_type_bases)
        lines = []
        if collection_kind == "list":
            lines.append(f"write_be({buf}, static_cast<uint32_t>({value}.size()));")
        lines.append(f"for (const auto& _e : {value}) {elem}")
        return lines
    return [_write_scalar(type_name, value, buf, custom_type_kinds, custom_type_bases)]


# --- Deserialize -------------------------------------------------------------
# Tüm read_* fonksiyonları offset'i referansla alır ve okuduğu kadar ilerletir;
# bu yüzden üretilen kodda elle "off += sizeof(...)" yazılmaz.

def _read_scalar(
    type_name: str,
    off: str,
    custom_type_kinds: Dict[str, str],
    custom_type_bases: Dict[str, str],
) -> str:
    """Tek bir skalar değeri okuyan ifade (offset'i ilerletir)."""
    if type_name == "bool":
        return f"read_bool(data, {off})"
    if type_name == "string":
        return f"read_string(data, {off})"
    kind = custom_type_kinds.get(type_name)
    if kind in ("STRUCT", "BITFIELD"):
        return f"read_{type_name}(data, {off})"
    if kind == "ENUM":
        base = custom_type_bases.get(type_name, "uint8_t")
        return f"static_cast<{type_name}>(read_be<{base}>(data, {off}))"
    return f"read_be<{to_cpp(type_name)}>(data, {off})"


def _read_lines(
    type_name: str,
    collection_kind: Optional[str],
    array_size: Optional[int],
    target: str,
    off: str,
    declare: bool,
    custom_type_kinds: Dict[str, str],
    custom_type_bases: Dict[str, str],
) -> List[str]:
    """Skalar / list / array bir değeri 'target'a okuyan satırlar.

    declare=True ise target yeni bir yerel değişken olarak tanımlanır (mesaj
    parametreleri), aksi halde var olan bir alana atanır (struct alanları).
    """
    elem = _read_scalar(type_name, off, custom_type_kinds, custom_type_bases)
    full = value_cpp_type(type_name, collection_kind, array_size)

    if collection_kind == "list":
        lines = [f"{full} {target};"] if declare else []
        lines.append(f"for (uint32_t _i = 0, _n = read_be<uint32_t>(data, {off}); _i < _n; ++_i)")
        lines.append(f"    {target}.push_back({elem});")
        return lines
    if collection_kind == "array":
        lines = [f"{full} {target}{{}};"] if declare else []
        lines.append(f"for (auto& _e : {target}) _e = {elem};")
        return lines
    if declare:
        return [f"{full} {target} = {elem};"]
    return [f"{target} = {elem};"]


# --- Jinja filter'ları için sarmalayıcılar -----------------------------------

def serialize_expr(
    p: Parameter,
    custom_type_kinds: Dict[str, str] = {},
    custom_type_bases: Dict[str, str] = {},
    indent: int = 4,
) -> str:
    """Mesaj parametresini 'payload'a yazan kod satırları."""
    return _join(
        _write_lines(p.type_name, p.collection_kind, p.name, "payload",
                     custom_type_kinds, custom_type_bases),
        indent,
    )


def deserialize_expr(
    p: Parameter,
    custom_type_kinds: Dict[str, str] = {},
    custom_type_bases: Dict[str, str] = {},
    offset_var: str = "_off",
    indent: int = 12,
) -> str:
    """Mesaj parametresini payload'dan okuyup yerel değişken tanımlayan satırlar."""
    return _join(
        _read_lines(p.type_name, p.collection_kind, p.array_size, p.name, offset_var,
                    True, custom_type_kinds, custom_type_bases),
        indent,
    )


def field_serialize(
    f: TypeField,
    custom_type_kinds: Dict[str, str] = {},
    custom_type_bases: Dict[str, str] = {},
    indent: int = 4,
) -> str:
    """Struct alanını 'v' buffer'ına yazan satırlar (Types.hpp)."""
    return _join(
        _write_lines(f.type_name, f.collection_kind, f"s.{f.name}", "v",
                     custom_type_kinds, custom_type_bases),
        indent,
    )


def field_deserialize(
    f: TypeField,
    custom_type_kinds: Dict[str, str] = {},
    custom_type_bases: Dict[str, str] = {},
    indent: int = 4,
) -> str:
    """Struct alanını payload'dan okuyan satırlar (Types.hpp)."""
    return _join(
        _read_lines(f.type_name, f.collection_kind, f.array_size, f"s.{f.name}", "off",
                    False, custom_type_kinds, custom_type_bases),
        indent,
    )


# ---------------------------------------------------------------------------
# Jinja2 environment
# ---------------------------------------------------------------------------

_env = Environment(undefined=StrictUndefined, trim_blocks=True, lstrip_blocks=True)
_env.filters["cpp_param"]        = lambda p: cpp_param(p)
# serialize/deserialize filter'ları _build_file_dict'te custom tip bilgisiyle yeniden bağlanır
_env.filters["serialize_expr"]    = lambda p: serialize_expr(p)
_env.filters["deserialize_expr"]  = lambda p: deserialize_expr(p)
_env.filters["field_serialize"]   = lambda f: field_serialize(f)
_env.filters["field_deserialize"] = lambda f: field_deserialize(f)
_env.filters["field_cpp_type"]    = lambda f: value_cpp_type(f.type_name, f.collection_kind, f.array_size)
_env.filters["is_primitive"]     = lambda t: is_primitive(t)
_env.filters["to_cpp"]           = lambda t: to_cpp(t)


# ---------------------------------------------------------------------------
# Template: Types.hpp
# ---------------------------------------------------------------------------

_TYPES_HPP = """\
#pragma once

#include <array>
#include <cstdint>
#include <string>
#include <vector>
#include "Serializer.hpp"

{% for ct in custom_types %}
{% if ct.kind.value == "STRUCT" %}
struct {{ ct.name }} {
    {% for f in ct.fields %}
    {{ f | field_cpp_type }} {{ f.name }}{% if f.default_value %} = {{ f.default_value }}{% endif %};
    {% endfor %}
};

inline void write_be(std::vector<uint8_t>& v, const {{ ct.name }}& s)
{
    {% for f in ct.fields %}
    {{ f | field_serialize }}
    {% endfor %}
}

inline {{ ct.name }} read_{{ ct.name }}(const std::vector<uint8_t>& data, size_t& off)
{
    {{ ct.name }} s{};
    {% for f in ct.fields %}
    {{ f | field_deserialize }}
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
    bf.raw = read_be<{{ base_cpp }}>(data, off);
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

    // Outgoing message interface. Returns false when the message was not sent
    // (contract handshake not completed / mismatched, or channel not connected).
    {% for msg in outgoing_messages %}
    virtual bool send{{ msg.name }}({{ msg.params | join(", ") }}) = 0;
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

#include "Handshake.hpp"
#include "I{{ class_name }}Sender.hpp"
#include "I{{ class_name }}Receiver.hpp"
#include <yazit/IChannel.hpp>
#include <array>
#include <atomic>
#include <cstdint>
#include <cstring>
#include <functional>
#include <memory>
#include <mutex>
#include <string>
#include <vector>

{% if svc.version == 0 %}
// WARNING: generated from unsaved interface changes (version 0 = draft).
// Save a version in Yazit and regenerate before shipping this code.
{% endif %}
class {{ class_name }} : public I{{ class_name }}Sender {
public:
    // Interface contract this code was generated from. The service sends it to
    // the peer right after the channel connects (see Handshake.hpp); data is
    // exchanged only when both sides carry the same contract hash.
    static constexpr const char* kLocalComponent       = "{{ svc.local_name }}";
    static constexpr const char* kRemoteComponent      = "{{ svc.remote_name }}";
    static constexpr const char* kInterfaceName        = "{{ svc.interface_name }}";
    static constexpr const char* kServiceName          = "{{ svc.service_name }}";
    static constexpr uint16_t    kInterfaceVersion     = {{ svc.version }};  // 0 = unsaved draft
    static constexpr const char* kInterfaceVersionDate = "{{ svc.version_date }}";  // UTC, empty for a draft
    static constexpr const char* kContractHash         = "{{ svc.contract_hash }}";

    using StateHandler     = yazit::IChannel::StateHandler;
    using HandshakeHandler = std::function<void(HandshakeState, const HandshakeInfo& peer)>;

    {{ class_name }}(std::shared_ptr<yazit::IChannel> channel,
                     I{{ class_name }}Receiver& receiver);

    // The service owns the channel's state handler (it starts the handshake on
    // Connected). Register your own state callback here, not on the channel.
    void setStateHandler(StateHandler handler);
    // Called when the peer's handshake arrives (Verified or Mismatch).
    void setHandshakeHandler(HandshakeHandler handler);
    // Receives every handshake / rejection log line. Default: std::cerr.
    void setLogHandler(HandshakeLogHandler handler);

    HandshakeState handshakeState() const { return handshake_.load(); }
    HandshakeInfo localHandshake() const;
    HandshakeInfo peerHandshake() const;

    // Outgoing messages — call these to send data to the remote side.
    // They return false (and log the reason) until the handshake is verified.
    {% for msg in outgoing_messages %}
    bool send{{ msg.name }}({{ msg.params | join(", ") }}) override;
    {% endfor %}

private:
    void handleRawMessage_(uint16_t msg_type, const std::vector<uint8_t>& data);
    void onChannelState_(yazit::ChannelState state);
    void onHandshake_(const std::vector<uint8_t>& data);
    bool ready_(const std::string& action);
    void log_(const std::string& line);

    std::shared_ptr<yazit::IChannel> channel_;
    I{{ class_name }}Receiver& receiver_;

    std::atomic<HandshakeState> handshake_{HandshakeState::Pending};
    mutable std::mutex mu_;
    StateHandler stateHandler_;
    HandshakeHandler handshakeHandler_;
    HandshakeLogHandler logHandler_ = default_handshake_log;
    HandshakeInfo peer_;
    std::string mismatch_;

    // Message type identifiers used in the framing header
    {% for msg in all_messages %}
    static constexpr uint16_t k{{ msg.name }}Id = {{ msg.id }};
    {% endfor %}
};
"""

# ---------------------------------------------------------------------------
# Template: Handshake.hpp
# ---------------------------------------------------------------------------

_HANDSHAKE_HPP = """\
#pragma once

#include "Serializer.hpp"

#include <cstdint>
#include <functional>
#include <iostream>
#include <string>
#include <vector>

// Contract handshake (Yazit handshake protocol 1).
//
// Right after the channel connects, each service sends one handshake frame
// (message id kHandshakeMsgId) describing the interface contract it was
// generated from. Data messages are exchanged only after the peer's handshake
// has arrived and its contract hash equals ours. Until then, and after a
// mismatch, incoming data is dropped and send*() returns false; every rejection
// is reported through the service's log handler.
//
// Payload (big-endian, Serializer.hpp encoding):
//   uint8  protocol           kHandshakeProtocol
//   string component          sender component name
//   string interface_name
//   string service
//   uint16 interface_version  0 = generated from an unsaved draft
//   string version_date       UTC ISO-8601 time the version was saved, empty for a draft
//   string contract_hash      sha256 (hex) of the interface contract
//   string build_time         __DATE__ " " __TIME__ of the sender's service code

constexpr uint16_t kHandshakeMsgId    = 0xFF00;
constexpr uint8_t  kHandshakeProtocol = 1;

enum class HandshakeState { Pending, Verified, Mismatch };

struct HandshakeInfo {
    uint8_t     protocol = kHandshakeProtocol;
    std::string component;
    std::string interface_name;
    std::string service;
    uint16_t    interface_version = 0;
    std::string version_date;
    std::string contract_hash;
    std::string build_time;
};

using HandshakeLogHandler = std::function<void(const std::string&)>;

inline void default_handshake_log(const std::string& line)
{
    std::cerr << "[yazit] " << line << '\\n';
}

inline std::vector<uint8_t> encode_handshake(const HandshakeInfo& h)
{
    std::vector<uint8_t> v;
    write_be(v, h.protocol);
    write_string(v, h.component);
    write_string(v, h.interface_name);
    write_string(v, h.service);
    write_be(v, h.interface_version);
    write_string(v, h.version_date);
    write_string(v, h.contract_hash);
    write_string(v, h.build_time);
    return v;
}

// Throws DecodeError on a truncated payload.
inline HandshakeInfo decode_handshake(const std::vector<uint8_t>& data)
{
    HandshakeInfo h;
    size_t off = 0;
    h.protocol = read_be<uint8_t>(data, off);
    if (h.protocol != kHandshakeProtocol)
        return h;  // unknown layout: keep only the protocol number
    h.component         = read_string(data, off);
    h.interface_name    = read_string(data, off);
    h.service           = read_string(data, off);
    h.interface_version = read_be<uint16_t>(data, off);
    h.version_date      = read_string(data, off);
    h.contract_hash     = read_string(data, off);
    h.build_time        = read_string(data, off);
    return h;
}

// "Robot v3 (2026-11-27T14:32:05Z, built Nov 27 2026 10:00:00, hash 1a2b3c4d)"
inline std::string describe_handshake(const HandshakeInfo& h)
{
    std::string s = h.component.empty() ? std::string("?") : h.component;
    s += h.interface_version == 0 ? " draft" : " v" + std::to_string(h.interface_version);
    s += " (";
    if (!h.version_date.empty())
        s += h.version_date + ", ";
    s += "built " + (h.build_time.empty() ? std::string("?") : h.build_time);
    s += ", hash " + h.contract_hash.substr(0, 8) + ")";
    return s;
}
"""

# ---------------------------------------------------------------------------
# Template: Serializer.hpp
# ---------------------------------------------------------------------------

_SERIALIZER_HPP = """\
#pragma once

#include <cstddef>
#include <cstdint>
#include <cstring>
#include <stdexcept>
#include <string>
#include <type_traits>
#include <vector>

// Wire format serialization helpers.
//
// All values are encoded big-endian on the wire. Integers are split into bytes
// with shifts (never by copying their memory), so these helpers produce the same
// bytes on little-endian and big-endian hosts.
//
// Every read_* function takes the offset by reference and advances it past the
// value it read. Reading past the end of the payload throws DecodeError.

class DecodeError : public std::runtime_error {
public:
    using std::runtime_error::runtime_error;
};

// Throws DecodeError unless n more bytes are available at off.
inline void ensure_available(const std::vector<uint8_t>& data, size_t off, size_t n)
{
    if (off > data.size() || data.size() - off < n)
        throw DecodeError("payload too short");
}

// --- Write ---

template <typename T>
inline void write_be(std::vector<uint8_t>& v, T val)
{
    static_assert(std::is_arithmetic_v<T> && !std::is_same_v<T, bool>,
                  "write_be: use write_bool / write_string, or a Types.hpp overload");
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

inline void write_bool(std::vector<uint8_t>& v, bool val)
{
    v.push_back(val ? 1 : 0);
}

// 4-byte length prefix + raw characters.
inline void write_string(std::vector<uint8_t>& v, const std::string& s)
{
    write_be(v, static_cast<uint32_t>(s.size()));
    v.insert(v.end(), s.begin(), s.end());
}

// --- Read ---

template <typename T>
inline T read_be(const std::vector<uint8_t>& data, size_t& off)
{
    static_assert(std::is_arithmetic_v<T> && !std::is_same_v<T, bool>,
                  "read_be: use read_bool / read_string, or a Types.hpp read_* function");
    if constexpr (std::is_floating_point_v<T>) {
        using U = std::conditional_t<sizeof(T) == 4, uint32_t, uint64_t>;
        U bits = read_be<U>(data, off);  // advances off
        T result;
        std::memcpy(&result, &bits, sizeof(T));
        return result;
    } else {
        ensure_available(data, off, sizeof(T));
        using U = std::make_unsigned_t<T>;
        U val = 0;
        for (size_t i = 0; i < sizeof(T); ++i)
            val = static_cast<U>(val | (static_cast<U>(data[off + i]) << ((sizeof(T) - 1 - i) * 8)));
        off += sizeof(T);
        return static_cast<T>(val);
    }
}

inline bool read_bool(const std::vector<uint8_t>& data, size_t& off)
{
    ensure_available(data, off, 1);
    return data[off++] != 0;
}

// 4-byte length prefix + raw characters.
inline std::string read_string(const std::vector<uint8_t>& data, size_t& off)
{
    uint32_t len = read_be<uint32_t>(data, off);
    ensure_available(data, off, len);
    auto first = data.begin() + static_cast<std::ptrdiff_t>(off);
    std::string s(first, first + static_cast<std::ptrdiff_t>(len));
    off += len;
    return s;
}
"""

# ---------------------------------------------------------------------------
# Template: {Server}_{Client}_{Service}.cpp
# ---------------------------------------------------------------------------

_SERVICE_CPP = """\
#include "{{ class_name }}.hpp"
#include "Serializer.hpp"

#include <stdexcept>
#include <utility>

namespace {
// Compile time of this file, sent in the handshake to tell builds apart.
const char* const kBuildTime = __DATE__ " " __TIME__;
}

// ---------------------------------------------------------------------------

{{ class_name }}::{{ class_name }}(
    std::shared_ptr<yazit::IChannel> channel,
    I{{ class_name }}Receiver& receiver)
    : channel_(std::move(channel))
    , receiver_(receiver)
{
    channel_->setMessageHandler(
        [this](uint16_t t, const std::vector<uint8_t>& d) {
            handleRawMessage_(t, d);
        });
    channel_->setStateHandler(
        [this](yazit::ChannelState s) {
            onChannelState_(s);
        });
}

void {{ class_name }}::setStateHandler(StateHandler handler)
{
    std::lock_guard<std::mutex> lk(mu_);
    stateHandler_ = std::move(handler);
}

void {{ class_name }}::setHandshakeHandler(HandshakeHandler handler)
{
    std::lock_guard<std::mutex> lk(mu_);
    handshakeHandler_ = std::move(handler);
}

void {{ class_name }}::setLogHandler(HandshakeLogHandler handler)
{
    std::lock_guard<std::mutex> lk(mu_);
    logHandler_ = std::move(handler);
}

HandshakeInfo {{ class_name }}::localHandshake() const
{
    HandshakeInfo h;
    h.component         = kLocalComponent;
    h.interface_name    = kInterfaceName;
    h.service           = kServiceName;
    h.interface_version = kInterfaceVersion;
    h.version_date      = kInterfaceVersionDate;
    h.contract_hash     = kContractHash;
    h.build_time        = kBuildTime;
    return h;
}

HandshakeInfo {{ class_name }}::peerHandshake() const
{
    std::lock_guard<std::mutex> lk(mu_);
    return peer_;
}

// --- Contract handshake ---

void {{ class_name }}::onChannelState_(yazit::ChannelState state)
{
    if (state == yazit::ChannelState::Connected) {
        handshake_ = HandshakeState::Pending;
        if (!channel_->send(kHandshakeMsgId, encode_handshake(localHandshake())))
            log_(std::string(kInterfaceName) + "/" + kServiceName + ": could not send the contract handshake");
    } else {
        handshake_ = HandshakeState::Pending;
    }

    StateHandler h;
    { std::lock_guard<std::mutex> lk(mu_); h = stateHandler_; }
    if (h) h(state);
}

void {{ class_name }}::onHandshake_(const std::vector<uint8_t>& data)
{
    const HandshakeInfo local = localHandshake();
    HandshakeInfo peer;
    std::string problem;
    try {
        peer = decode_handshake(data);
        if (peer.protocol != kHandshakeProtocol)
            problem = "unsupported handshake protocol " + std::to_string(peer.protocol);
        else if (peer.service != local.service)
            problem = "peer service is " + peer.service;
        else if (peer.contract_hash != local.contract_hash)
            problem = peer.interface_version != 0 && local.interface_version != 0
                      && peer.interface_version != local.interface_version
                ? (peer.interface_version < local.interface_version
                       ? "peer runs an older contract" : "peer runs a newer contract")
                : "contract hash differs";
    } catch (const DecodeError&) {
        problem = "malformed handshake";
    }

    const std::string label = std::string(kInterfaceName) + "/" + kServiceName;
    std::string line;
    if (problem.empty()) {
        line = label + ": contract verified with " + describe_handshake(peer);
    } else {
        line = label + " contract mismatch: local " + describe_handshake(local)
             + ", peer " + describe_handshake(peer) + " - " + problem
             + "; data exchange blocked";
    }

    HandshakeHandler h;
    {
        std::lock_guard<std::mutex> lk(mu_);
        peer_ = peer;
        mismatch_ = problem.empty() ? std::string() : line;
        h = handshakeHandler_;
    }
    const HandshakeState state = problem.empty() ? HandshakeState::Verified : HandshakeState::Mismatch;
    handshake_ = state;
    log_(line);
    if (h) h(state, peer);
}

bool {{ class_name }}::ready_(const std::string& action)
{
    switch (handshake_.load()) {
    case HandshakeState::Verified:
        return true;
    case HandshakeState::Pending:
        log_(std::string(kInterfaceName) + "/" + kServiceName + ": " + action
             + " refused - contract handshake with the peer has not completed");
        return false;
    case HandshakeState::Mismatch:
    default: {
        std::string reason;
        { std::lock_guard<std::mutex> lk(mu_); reason = mismatch_; }
        log_(action + " refused - " + reason);
        return false;
    }
    }
}

void {{ class_name }}::log_(const std::string& line)
{
    HandshakeLogHandler h;
    { std::lock_guard<std::mutex> lk(mu_); h = logHandler_; }
    if (h) h(line);
}

// --- Outgoing messages ---

{% for msg in outgoing_messages %}
bool {{ class_name }}::send{{ msg.name }}({{ msg.params | join(", ") }})
{
    if (!ready_("send{{ msg.name }}"))
        return false;
    std::vector<uint8_t> payload;
    {% for p in msg.raw_params %}
    {{ p | serialize_expr }}
    {% endfor %}
    return channel_->send(k{{ msg.name }}Id, payload);
}

{% endfor %}
// --- Incoming message dispatch ---

void {{ class_name }}::handleRawMessage_(uint16_t msg_type, const std::vector<uint8_t>& data)
{
    if (msg_type == kHandshakeMsgId) {
        onHandshake_(data);
        return;
    }
    if (!ready_("incoming message " + std::to_string(msg_type)))
        return;

    {% if incoming_messages %}
    {% if not (incoming_messages | selectattr('raw_params') | list) %}
    (void)data;  // no incoming message on this service has parameters
    {% endif %}
    try {
        switch (msg_type) {
        {% for msg in incoming_messages %}
        case k{{ msg.name }}Id: {
            {% if msg.raw_params %}
            size_t _off = 0;
            {% for p in msg.raw_params %}
            {{ p | deserialize_expr }}
            {% endfor %}
            {% endif %}
            receiver_.on{{ msg.name }}({{ msg.raw_params | map(attribute='name') | join(", ") }});
            break;
        }
        {% endfor %}
        default:
            break;
        }
    } catch (const DecodeError&) {
        // Truncated or malformed payload: drop the message.
    }
    {% else %}
    // This side receives no messages on this service.
    (void)msg_type;
    (void)data;
    {% endif %}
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

# Yazit comm-lib root. It provides two targets:
#   yazit-channel : header-only yazit::IChannel interface (all the generated code needs)
#   yazit-comm    : bundled TCP implementation (TcpClientChannel / TcpServerChannel)
# To use another transport, implement yazit::IChannel and link only {{ component_name }}_iface.
if(NOT DEFINED YAZIT_COMM_DIR)
    set(YAZIT_COMM_DIR "" CACHE PATH "Path to yazit comm-lib root")
endif()

add_subdirectory(${YAZIT_COMM_DIR} yazit-comm-build)

add_library({{ component_name }}_iface STATIC
    {% for svc in services %}
    {{ svc.class_name }}.cpp
    {% endfor %}
)

target_include_directories({{ component_name }}_iface PUBLIC
    ${CMAKE_CURRENT_SOURCE_DIR}
)

target_link_libraries({{ component_name }}_iface PUBLIC yazit-channel)

# Example app (uses the bundled TCP channels)
add_executable({{ component_name }}_example example.cpp)
target_link_libraries({{ component_name }}_example PRIVATE {{ component_name }}_iface yazit-comm)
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
//     MOCK_METHOD(bool, send{{ msg.name }}, ({{ msg.params | join(", ") }}), (override));
//     {% endfor %}
// };
{% endfor %}
// ---

#include <yazit/TcpClientChannel.hpp>
#include <yazit/TcpServerChannel.hpp>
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
    //   auto channel = std::make_shared<yazit::TcpClientChannel>("127.0.0.1", PORT);
    //   channel->setReconnectInterval(std::chrono::seconds(2));
    //
    // Server side example:
    //   auto channel = std::make_shared<yazit::TcpServerChannel>(PORT);

    //
    // Or use your own transport: any class implementing yazit::IChannel works.

    std::shared_ptr<yazit::IChannel> channel; // replace with TcpClientChannel, TcpServerChannel or your own IChannel

    {% for svc in services %}
    My{{ svc.class_name }}Receiver receiver_{{ loop.index }};
    {{ svc.class_name }} svc_{{ loop.index }}(channel, receiver_{{ loop.index }});
    // Data flows only after both sides agree on the contract (v{{ svc.version }}, hash {{ svc.contract_hash[:8] }}).
    // svc_{{ loop.index }}.setHandshakeHandler([](HandshakeState state, const HandshakeInfo& peer) {
    //     if (state == HandshakeState::Verified) { /* safe to send now */ }
    // });
    // channel->open();
    {% for msg in svc.outgoing_messages %}
    // svc_{{ loop.index }}.send{{ msg.name }}(/* args */);  // false until the handshake is verified
    {% endfor %}
    {% endfor %}

    return 0;
}
"""


# ---------------------------------------------------------------------------
# Veri sınıfları
# ---------------------------------------------------------------------------

@dataclass
class InterfaceSource:
    """Kod üretiminin girdisi: bir arayüzün sözleşmesi ve versiyon bilgisi.

    Güncel halden üretimde sözleşme DB'den o an kurulur; sürümden üretimde
    versiyon snapshot'ından gelir. Üretici yalnızca sözleşmeyi okur, böylece iki
    yol aynı kodu verir.
    """
    contract: Dict[str, Any]
    version: int          # 0 = kaydedilmemiş taslak
    version_date: str     # UTC ISO-8601, taslakta ""
    contract_hash: str


class TypeConflictError(Exception):
    """Bileşenin arayüzleri aynı adlı bir tipi farklı tanımlarla kullanıyor."""

    def __init__(self, conflicts: List[Dict[str, Any]]):
        super().__init__("type conflict")
        self.conflicts = conflicts   # [{"type": ad, "interfaces": [arayüz adları]}]


@dataclass
class MsgInfo:
    name: str
    id: int
    params: List[str]       # cpp_param string listesi
    raw_params: List[Any]


@dataclass
class SvcInfo:
    class_name: str
    outgoing_messages: List[MsgInfo]
    incoming_messages: List[MsgInfo]
    local_name: str = ""
    remote_name: str = ""
    interface_name: str = ""
    service_name: str = ""
    version: int = 0
    version_date: str = ""
    contract_hash: str = ""

    @property
    def all_messages(self) -> List[MsgInfo]:
        return self.outgoing_messages + self.incoming_messages


# ---------------------------------------------------------------------------
# Sözleşme → üretici modeli
# ---------------------------------------------------------------------------

def _param_ns(p: Dict[str, Any]) -> SimpleNamespace:
    return SimpleNamespace(name=p["name"], type_name=p["type"],
                           collection_kind=p.get("collection"), array_size=p.get("array_size"))


def _type_ns(t: Dict[str, Any], idx: int) -> SimpleNamespace:
    kind = CustomTypeKind(t["kind"])
    fields = []
    for order, f in enumerate(t["fields"]):
        fields.append(SimpleNamespace(
            name=f["name"],
            order=order,
            type_name=f.get("type"),
            collection_kind=f.get("collection"),
            array_size=f.get("array_size"),
            default_value=f.get("default"),
            int_value=f.get("value"),
            bit_width=f.get("bit_width"),
        ))
    return SimpleNamespace(id=idx, name=t["name"], kind=kind, base_type=t.get("base_type"), fields=fields)


def merge_contract_types(contracts: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Sözleşmelerdeki tip tanımlarını birleştirir; bağımlılık sırasıyla döner.

    Aynı adlı tip farklı sözleşmelerde farklı tanımlanmışsa (ör. sürümde iki arayüz
    ortak bir struct'ın farklı versiyonlarını kullanıyorsa) TypeConflictError.
    """
    defs: Dict[str, Dict[str, Any]] = {}
    variants: Dict[str, Dict[str, List[str]]] = {}
    for c in contracts:
        for t in c.get("types", []):
            key = canonical_json(t)
            variants.setdefault(t["name"], {}).setdefault(key, []).append(c["interface"]["name"])
            defs.setdefault(t["name"], t)

    conflicts = [
        {"type": name, "interfaces": sorted({i for users in v.values() for i in users})}
        for name, v in variants.items() if len(v) > 1
    ]
    if conflicts:
        raise TypeConflictError(conflicts)

    out: List[Dict[str, Any]] = []
    done: set = set()

    def visit(name: str, stack: set) -> None:
        if name in done or name not in defs or name in stack:
            return
        stack.add(name)
        t = defs[name]
        if t["kind"] == "STRUCT":
            for f in t["fields"]:
                visit(f.get("type"), stack)
        stack.discard(name)
        done.add(name)
        out.append(t)

    for name in defs:
        visit(name, set())
    return out


# ---------------------------------------------------------------------------
# Ana üretim fonksiyonu
# ---------------------------------------------------------------------------

def _build_file_dict(
    component_id: int,
    component_name: str,
    sources: List[InterfaceSource],
    manifest: Optional[Dict[str, Any]] = None,
) -> Dict[str, str]:
    services_info: List[SvcInfo] = []

    for src in sources:
        c = src.contract
        comp_a, comp_b = c["component_a"], c["component_b"]
        this_is_a = (component_id == comp_a["id"])
        local_comp  = comp_a if this_is_a else comp_b
        remote_comp = comp_b if this_is_a else comp_a

        for svc in c["services"]:
            class_name = f"{local_comp['name']}_{remote_comp['name']}_{svc['name']}"
            outgoing: List[MsgInfo] = []
            incoming: List[MsgInfo] = []

            for msg in svc["messages"]:
                a_sends = (msg["direction"] == MessageDirection.A_TO_B.value)
                params = [_param_ns(p) for p in msg["params"]]
                info = MsgInfo(
                    name=msg["name"],
                    id=msg["id"],
                    params=[cpp_param(p) for p in params],
                    raw_params=params,
                )
                (outgoing if this_is_a == a_sends else incoming).append(info)

            services_info.append(SvcInfo(
                class_name=class_name,
                outgoing_messages=outgoing,
                incoming_messages=incoming,
                local_name=local_comp["name"],
                remote_name=remote_comp["name"],
                interface_name=c["interface"]["name"],
                service_name=svc["name"],
                version=src.version,
                version_date=src.version_date,
                contract_hash=src.contract_hash,
            ))

    # Yalnızca bu bileşenin arayüzlerinin kullandığı tipler, bağımlılık sırasıyla
    custom_types = [_type_ns(t, i) for i, t in enumerate(merge_contract_types([s.contract for s in sources]))]

    has_custom_types = bool(custom_types)
    prefix = component_name
    files: Dict[str, str] = {}

    custom_type_kinds = {ct.name: ct.kind.value for ct in custom_types}
    custom_type_bases = {ct.name: to_cpp(ct.base_type or "uint8") for ct in custom_types}
    _env.filters["serialize_expr"]    = lambda p: serialize_expr(p, custom_type_kinds, custom_type_bases)
    _env.filters["deserialize_expr"]  = lambda p: deserialize_expr(p, custom_type_kinds, custom_type_bases)
    _env.filters["field_serialize"]   = lambda f: field_serialize(f, custom_type_kinds, custom_type_bases)
    _env.filters["field_deserialize"] = lambda f: field_deserialize(f, custom_type_kinds, custom_type_bases)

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
    files[f"{prefix}/Handshake.hpp"] = _HANDSHAKE_HPP

    if has_custom_types:
        files[f"{prefix}/Types.hpp"] = _env.from_string(_TYPES_HPP).render(
            custom_types=custom_types,
            custom_type_kinds=custom_type_kinds,
            custom_type_bases=custom_type_bases,
            bitfield_infos_map=bitfield_infos_map,
        )

    for svc in services_info:
        ctx = dict(
            svc=svc,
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
        component_name=component_name,
        services=services_info,
    )
    files[f"{prefix}/example.cpp"] = _env.from_string(_EXAMPLE_CPP).render(
        component_name=component_name,
        services=services_info,
        has_custom_types=has_custom_types,
    )

    if manifest is not None:
        files[f"{prefix}/yazit-versions.json"] = json.dumps(manifest, indent=2, ensure_ascii=False) + "\n"

    return files


def generate_zip(
    component_id: int,
    component_name: str,
    sources: List[InterfaceSource],
    manifest: Optional[Dict[str, Any]] = None,
) -> bytes:
    files = _build_file_dict(component_id, component_name, sources, manifest)
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for path, content in files.items():
            zf.writestr(path, content)
    return buf.getvalue()


def generate_preview(
    component_id: int,
    component_name: str,
    sources: List[InterfaceSource],
    manifest: Optional[Dict[str, Any]] = None,
) -> List[Dict[str, str]]:
    files = _build_file_dict(component_id, component_name, sources, manifest)
    return [{"name": path, "content": content} for path, content in files.items()]
