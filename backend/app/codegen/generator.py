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
    Message, MessageDirection, Parameter, Project, Service, TypeField,
)
from app.versioning.service import live_contract_info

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
#include "Contract.hpp"
#include <yazit/IChannel.hpp>
#include <array>
#include <atomic>
#include <cstdint>
#include <cstring>
#include <functional>
#include <memory>
#include <string>
#include <vector>

class {{ class_name }} : public I{{ class_name }}Sender {
public:
    {{ class_name }}(std::shared_ptr<yazit::IChannel> channel,
                     I{{ class_name }}Receiver& receiver);

    // Outgoing messages — call these to send data to the remote side
    {% for msg in outgoing_messages %}
    void send{{ msg.name }}({{ msg.params | join(", ") }}) override;
    {% endfor %}

    // --- Interface contract check (see Contract.hpp) ---

    // Contract of the interface this code was generated from.
    static const ContractInfo kContract;

    using ContractHandler = std::function<void(ContractStatus status, const ContractInfo& peer)>;

    // Strict (default): data messages are neither sent nor delivered until the peer's
    // contract matches. Permissive: only report a mismatch. Set before channel->open().
    void setContractPolicy(ContractPolicy policy);

    // Called from the receive thread when the check result changes. Without a handler
    // a mismatch is written to std::cerr. Set before channel->open().
    void setContractHandler(ContractHandler handler);

    // Call every time the channel connects: resets the status and sends our contract.
    // The peer answers with its own, so it is enough for one side to call it.
    void announceContract();

    ContractStatus contractStatus() const { return contractStatus_.load(); }

private:
    void handleRawMessage_(uint16_t msg_type, const std::vector<uint8_t>& data);
    void handleContractHello_(const std::vector<uint8_t>& data);
    bool canExchange_() const;

    std::shared_ptr<yazit::IChannel> channel_;
    I{{ class_name }}Receiver& receiver_;

    ContractPolicy contractPolicy_ = ContractPolicy::Strict;
    ContractHandler contractHandler_;
    std::atomic<ContractStatus> contractStatus_{ContractStatus::Unknown};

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
# Template: Contract.hpp
# ---------------------------------------------------------------------------

_CONTRACT_HPP = """\
#pragma once

#include "Serializer.hpp"

#include <algorithm>
#include <array>
#include <cstddef>
#include <cstdint>
#include <string>
#include <vector>

// Interface contract check.
//
// Each service class embeds the contract of the interface it was generated from
// (kContract). Peers exchange it as an ordinary message (ID 0xFF00) through
// IChannel::send and the message handler, so any transport that carries
// (msg_type, payload) supports it without extra code.
//
// Payload: [u8 format = 1][u8 flags, bit0 = reply][string interface][u32 version][32-byte sha256]
// Only the hash decides a match. Version 0 means the code was generated from
// unsaved interface changes. A hello without the reply flag is answered once.

constexpr uint16_t kContractHelloId     = 0xFF00;
constexpr uint8_t  kContractHelloFormat = 1;

enum class ContractPolicy { Strict, Permissive };
enum class ContractStatus { Unknown, Matched, Mismatched };

struct ContractInfo {
    std::string name;                 // interface name
    uint32_t version = 0;             // 0 = unsaved changes
    std::array<uint8_t, 32> hash{};   // sha256 of the interface contract
};

inline std::vector<uint8_t> encode_contract_hello(const ContractInfo& info, bool reply)
{
    std::vector<uint8_t> v;
    write_be(v, kContractHelloFormat);
    write_be(v, static_cast<uint8_t>(reply ? 0x01 : 0x00));
    write_string(v, info.name);
    write_be(v, info.version);
    v.insert(v.end(), info.hash.begin(), info.hash.end());
    return v;
}

// Throws DecodeError on a short payload or an unknown format.
inline ContractInfo decode_contract_hello(const std::vector<uint8_t>& data, bool& reply)
{
    size_t off = 0;
    if (read_be<uint8_t>(data, off) != kContractHelloFormat)
        throw DecodeError("unknown contract hello format");
    reply = (read_be<uint8_t>(data, off) & 0x01) != 0;
    ContractInfo info;
    info.name = read_string(data, off);
    info.version = read_be<uint32_t>(data, off);
    ensure_available(data, off, info.hash.size());
    std::copy_n(data.begin() + static_cast<std::ptrdiff_t>(off), info.hash.size(), info.hash.begin());
    return info;
}

// "Name v3 (1a2b3c4d5e6f)" - for logs.
inline std::string describe_contract(const ContractInfo& info)
{
    static const char* digits = "0123456789abcdef";
    std::string hex;
    for (size_t i = 0; i < 6; ++i) {
        hex += digits[info.hash[i] >> 4];
        hex += digits[info.hash[i] & 0x0F];
    }
    std::string version = info.version ? "v" + std::to_string(info.version) : "unsaved";
    return info.name + " " + version + " (" + hex + ")";
}
"""

# ---------------------------------------------------------------------------
# Template: {Server}_{Client}_{Service}.cpp
# ---------------------------------------------------------------------------

_SERVICE_CPP = """\
#include "{{ class_name }}.hpp"
#include "Serializer.hpp"

#include <iostream>
#include <stdexcept>

// Interface {{ contract.name }}, {{ ("version " ~ contract.version) if contract.version else "unsaved changes (version 0)" }}
const ContractInfo {{ class_name }}::kContract = {
    "{{ contract.name | cpp_string }}",
    {{ contract.version }}u,
    {{ '{{' }}
        {% for row in contract.hash_rows %}
        {{ row }}{{ "," if not loop.last }}
        {% endfor %}
    {{ '}}' }},
};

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
}

// --- Outgoing messages ---

{% for msg in outgoing_messages %}
void {{ class_name }}::send{{ msg.name }}({{ msg.params | join(", ") }})
{
    if (!canExchange_())
        return;  // Strict policy: peer contract not verified yet
    std::vector<uint8_t> payload;
    {% for p in msg.raw_params %}
    {{ p | serialize_expr }}
    {% endfor %}
    channel_->send(k{{ msg.name }}Id, payload);
}

{% endfor %}
// --- Interface contract check ---

void {{ class_name }}::setContractPolicy(ContractPolicy policy)
{
    contractPolicy_ = policy;
}

void {{ class_name }}::setContractHandler(ContractHandler handler)
{
    contractHandler_ = std::move(handler);
}

void {{ class_name }}::announceContract()
{
    contractStatus_ = ContractStatus::Unknown;
    channel_->send(kContractHelloId, encode_contract_hello(kContract, false));
}

bool {{ class_name }}::canExchange_() const
{
    return contractPolicy_ == ContractPolicy::Permissive
        || contractStatus_.load() == ContractStatus::Matched;
}

void {{ class_name }}::handleContractHello_(const std::vector<uint8_t>& data)
{
    ContractInfo peer;
    bool reply = false;
    try {
        peer = decode_contract_hello(data, reply);
    } catch (const DecodeError&) {
        return;  // malformed hello: ignore
    }
    if (!reply)
        channel_->send(kContractHelloId, encode_contract_hello(kContract, true));

    const ContractStatus status = (peer.hash == kContract.hash)
        ? ContractStatus::Matched : ContractStatus::Mismatched;
    // Both sides announcing produces two hellos; report only when the result changes.
    if (contractStatus_.exchange(status) == status)
        return;

    if (contractHandler_) {
        contractHandler_(status, peer);
    } else if (status == ContractStatus::Mismatched) {
        std::cerr << "[{{ class_name }}] contract mismatch: local " << describe_contract(kContract)
                  << ", peer " << describe_contract(peer)
                  << (contractPolicy_ == ContractPolicy::Strict ? " - messages blocked" : "") << "\\n";
    }
}

// --- Incoming message dispatch ---

void {{ class_name }}::handleRawMessage_(uint16_t msg_type, const std::vector<uint8_t>& data)
{
    if (msg_type == kContractHelloId) {
        handleContractHello_(data);
        return;
    }
    {% if incoming_messages %}
    if (!canExchange_())
        return;  // Strict policy: peer contract not verified yet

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
//     MOCK_METHOD(void, send{{ msg.name }}, ({{ msg.params | join(", ") }}), (override));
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
    {% endfor %}

    // Interface contract check (Contract.hpp): announce on every connect. Until the
    // peer's contract matches, the default Strict policy blocks data messages.
    // channel->setStateHandler([&](yazit::ChannelState s) {
    //     if (s == yazit::ChannelState::Connected) {
    {% for svc in services %}
    //         svc_{{ loop.index }}.announceContract();
    {% endfor %}
    //     }
    // });
    {% if services %}
    // svc_1.setContractHandler([](ContractStatus status, const ContractInfo& peer) {
    //     if (status == ContractStatus::Mismatched)
    //         std::cerr << "peer uses " << describe_contract(peer) << "\\n";
    // });
    // svc_1.setContractPolicy(ContractPolicy::Permissive);  // only warn, keep exchanging
    {% endif %}

    // channel->open();
    {% for svc in services %}
    {% set svc_index = loop.index %}
    {% for msg in svc.outgoing_messages %}
    // svc_{{ svc_index }}.send{{ msg.name }}(/* args */);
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
class ContractCtx:
    name: str
    version: int
    hash_rows: List[str]    # sha256 baytları, C++ initializer satırları (8'er)


def _contract_ctx(iface: Interface, custom_types: List[CustomType]) -> ContractCtx:
    version, digest = live_contract_info(iface, custom_types)
    raw = bytes.fromhex(digest)
    rows = [", ".join(f"0x{b:02x}" for b in raw[i:i + 8]) for i in range(0, len(raw), 8)]
    return ContractCtx(name=iface.name, version=version, hash_rows=rows)


def _cpp_string(value: str) -> str:
    return value.replace("\\", "\\\\").replace('"', '\\"')


_env.filters["cpp_string"] = _cpp_string


@dataclass
class SvcInfo:
    class_name: str
    outgoing_messages: List[MsgInfo]
    incoming_messages: List[MsgInfo]
    contract: ContractCtx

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
        contract = _contract_ctx(iface, custom_types)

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
                contract=contract,
            ))

    # Insertion order (id ascending) guarantees dependency-safe declaration order.
    custom_types = sorted(custom_types, key=lambda ct: ct.id)

    has_custom_types = bool(custom_types)
    prefix = component.name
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
    files[f"{prefix}/Contract.hpp"] = _CONTRACT_HPP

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
            contract=svc.contract,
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
