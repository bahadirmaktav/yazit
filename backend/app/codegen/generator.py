"""
Kod üretim motoru.

Girdi, bileşenin arayüzlerinin sözleşmeleridir (InterfaceSource; güncel halden ya da
bir proje sürümündeki versiyon snapshot'larından). Bir bileşen için:
  - Serializer.hpp, ServiceLink.hpp (kanal başına servis yönlendirme + sözleşme el sıkışması)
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

#include "ServiceLink.hpp"
#include "I{{ class_name }}Sender.hpp"
#include "I{{ class_name }}Receiver.hpp"
#include <array>
#include <cstdint>
#include <memory>
#include <string>
#include <vector>

{% if svc.version == 0 %}
// WARNING: generated from unsaved interface changes (version 0 = draft).
// Save a version in Yazit and regenerate before shipping this code.
{% endif %}
class {{ class_name }} : public I{{ class_name }}Sender {
public:
    // Interface contract this code was generated from. It is sent to the peer
    // when the channel connects (see ServiceLink.hpp); data is exchanged only
    // when both sides carry the same contract hash.
    static constexpr const char* kLocalComponent   = "{{ svc.local_name }}";
    static constexpr const char* kRemoteComponent  = "{{ svc.remote_name }}";
    static constexpr const char* kInterfaceName    = "{{ svc.interface_name }}";
    static constexpr const char* kServiceName      = "{{ svc.service_name }}";
    static constexpr uint16_t    kInterfaceVersion = {{ svc.version }};  // 0 = unsaved draft
    static constexpr const char* kContractHash     = "{{ svc.contract_hash }}";

    // link: the ServiceLink of the channel that connects to {{ svc.remote_name }}.
    // Every service talking over that channel attaches to the same link.
    {{ class_name }}(std::shared_ptr<ServiceLink> link,
                     I{{ class_name }}Receiver& receiver);
    ~{{ class_name }}() override;

    {{ class_name }}(const {{ class_name }}&) = delete;
    {{ class_name }}& operator=(const {{ class_name }}&) = delete;

    // True once the peer's handshake carried the same contract hash.
    bool contractVerified() const { return endpoint_.verified.load(); }

    // Outgoing messages — call these to send data to the remote side.
    // They return false (and log the reason) until the contract is verified.
    {% for msg in outgoing_messages %}
    bool send{{ msg.name }}({{ msg.params | join(", ") }}) override;
    {% endfor %}

private:
    void handleMessage_(uint16_t msg_type, const std::vector<uint8_t>& data);

    std::shared_ptr<ServiceLink> link_;
    I{{ class_name }}Receiver& receiver_;
    ServiceLink::Endpoint endpoint_;

    // Message type identifiers used in the framing header
    {% for msg in all_messages %}
    static constexpr uint16_t k{{ msg.name }}Id = {{ msg.id }};
    {% endfor %}
};
"""

# ---------------------------------------------------------------------------
# Template: ServiceLink.hpp
# ---------------------------------------------------------------------------

_LINK_HPP = """\
#pragma once

#include "Serializer.hpp"

#include <yazit/IChannel.hpp>

#include <algorithm>
#include <atomic>
#include <cstdint>
#include <functional>
#include <iostream>
#include <iterator>
#include <map>
#include <memory>
#include <mutex>
#include <string>
#include <utility>
#include <vector>

// One ServiceLink per channel. Every generated service that talks over the
// channel attaches to it. The link owns the channel's message and state
// handlers, routes incoming frames to the right service and runs the contract
// handshake. Close the channel before destroying the link and its services.
//
// Contract handshake: when the channel connects, each attached service sends
// one frame (message id kHandshakeMsgId) with its contract. A service exchanges
// data only after the peer's frame for the same interface/service has arrived
// with an equal contract hash. Until then incoming data is dropped, send*()
// returns false and the reason goes to the log handler.
//
// Handshake payload (big-endian, Serializer.hpp encoding):
//   uint8  protocol        kHandshakeProtocol
//   string interface_name
//   string service
//   uint16 version         interface version, 0 = generated from unsaved changes
//   string contract_hash   sha256 (hex) of the interface contract

constexpr uint16_t kHandshakeMsgId    = 0xFF00;
constexpr uint8_t  kHandshakeProtocol = 2;

struct ServiceContract {
    const char* interface_name = "";
    const char* service        = "";
    uint16_t    version        = 0;
    const char* contract_hash  = "";
};

class ServiceLink {
public:
    using StateHandler   = yazit::IChannel::StateHandler;
    using LogHandler     = std::function<void(const std::string&)>;
    using MessageHandler = yazit::IChannel::MessageHandler;

    // Per-service registration, owned by the generated service.
    struct Endpoint {
        ServiceContract       contract;
        std::vector<uint16_t> incoming_ids;
        MessageHandler        on_message;
        std::atomic<bool>     verified{false};
        std::string           problem;  // mismatch reason (guarded by the link), empty while pending
    };

    explicit ServiceLink(std::shared_ptr<yazit::IChannel> channel)
        : channel_(std::move(channel))
    {
        channel_->setMessageHandler(
            [this](uint16_t t, const std::vector<uint8_t>& d) { onFrame_(t, d); });
        channel_->setStateHandler(
            [this](yazit::ChannelState s) { onState_(s); });
    }

    ~ServiceLink()
    {
        channel_->setMessageHandler(nullptr);
        channel_->setStateHandler(nullptr);
    }

    ServiceLink(const ServiceLink&) = delete;
    ServiceLink& operator=(const ServiceLink&) = delete;

    const std::shared_ptr<yazit::IChannel>& channel() const { return channel_; }

    // The link owns the channel's state handler: register your own callback here.
    void setStateHandler(StateHandler handler)
    {
        std::lock_guard<std::mutex> lk(mu_);
        stateHandler_ = std::move(handler);
    }

    // Receives handshake results and refused messages. Default: std::cerr.
    void setLogHandler(LogHandler handler)
    {
        std::lock_guard<std::mutex> lk(mu_);
        logHandler_ = std::move(handler);
    }

    // --- Used by the generated services ---

    void attach(Endpoint* ep)
    {
        bool have_peer = false;
        Peer peer;
        {
            std::lock_guard<std::mutex> lk(mu_);
            endpoints_.push_back(ep);
            for (uint16_t id : ep->incoming_ids)
                routes_[id] = ep;
            auto it = peers_.find(key_(ep->contract.interface_name, ep->contract.service));
            if (it != peers_.end()) { have_peer = true; peer = it->second; }
        }
        // Attached after the channel connected: introduce ourselves now
        if (channel_->state() == yazit::ChannelState::Connected)
            sendHandshake_(*ep);
        if (have_peer)
            verify_(*ep, peer);
    }

    void detach(Endpoint* ep)
    {
        std::lock_guard<std::mutex> lk(mu_);
        endpoints_.erase(std::remove(endpoints_.begin(), endpoints_.end(), ep), endpoints_.end());
        for (auto it = routes_.begin(); it != routes_.end();)
            it = it->second == ep ? routes_.erase(it) : std::next(it);
    }

    // True when the endpoint may exchange data; otherwise logs why `action` was refused.
    bool ready(Endpoint& ep, const std::string& action)
    {
        if (ep.verified.load())
            return true;
        std::string problem;
        { std::lock_guard<std::mutex> lk(mu_); problem = ep.problem; }
        log_(label_(ep) + ": " + action + " refused - "
             + (problem.empty() ? "contract handshake with the peer has not completed" : problem));
        return false;
    }

    bool send(uint16_t type, const std::vector<uint8_t>& payload) { return channel_->send(type, payload); }

private:
    struct Peer { uint16_t version = 0; std::string hash; };

    static std::string key_(const std::string& iface, const std::string& service) { return iface + "/" + service; }
    static std::string label_(const Endpoint& ep) { return key_(ep.contract.interface_name, ep.contract.service); }
    static std::string version_(uint16_t v) { return v == 0 ? std::string("draft") : "v" + std::to_string(v); }

    void onState_(yazit::ChannelState state)
    {
        std::vector<Endpoint*> eps;
        StateHandler h;
        {
            std::lock_guard<std::mutex> lk(mu_);
            peers_.clear();
            for (Endpoint* ep : endpoints_) { ep->verified = false; ep->problem.clear(); }
            eps = endpoints_;
            h = stateHandler_;
        }
        if (state == yazit::ChannelState::Connected)
            for (Endpoint* ep : eps)
                sendHandshake_(*ep);
        if (h) h(state);
    }

    void sendHandshake_(const Endpoint& ep)
    {
        std::vector<uint8_t> v;
        write_be(v, kHandshakeProtocol);
        write_string(v, ep.contract.interface_name);
        write_string(v, ep.contract.service);
        write_be(v, ep.contract.version);
        write_string(v, ep.contract.contract_hash);
        if (!channel_->send(kHandshakeMsgId, v))
            log_(label_(ep) + ": could not send the contract handshake");
    }

    void onFrame_(uint16_t type, const std::vector<uint8_t>& data)
    {
        if (type == kHandshakeMsgId) {
            onHandshake_(data);
            return;
        }
        Endpoint* ep = nullptr;
        {
            std::lock_guard<std::mutex> lk(mu_);
            auto it = routes_.find(type);
            if (it != routes_.end()) ep = it->second;
        }
        if (!ep) {
            log_("incoming message " + std::to_string(type) + " dropped - no attached service handles it");
            return;
        }
        if (ready(*ep, "incoming message " + std::to_string(type)))
            ep->on_message(type, data);
    }

    void onHandshake_(const std::vector<uint8_t>& data)
    {
        std::string iface, service;
        Peer peer;
        try {
            size_t off = 0;
            const uint8_t protocol = read_be<uint8_t>(data, off);
            if (protocol != kHandshakeProtocol) {
                log_("peer handshake protocol " + std::to_string(protocol) + " is not supported (expected "
                     + std::to_string(kHandshakeProtocol) + ") - regenerate the code on both sides");
                return;
            }
            iface        = read_string(data, off);
            service      = read_string(data, off);
            peer.version = read_be<uint16_t>(data, off);
            peer.hash    = read_string(data, off);
        } catch (const DecodeError&) {
            log_("malformed contract handshake dropped");
            return;
        }

        Endpoint* ep = nullptr;
        {
            std::lock_guard<std::mutex> lk(mu_);
            peers_[key_(iface, service)] = peer;
            for (Endpoint* e : endpoints_)
                if (iface == e->contract.interface_name && service == e->contract.service) { ep = e; break; }
        }
        if (ep)
            verify_(*ep, peer);
        else
            log_(key_(iface, service) + ": peer offers this service, no local service attached");
    }

    void verify_(Endpoint& ep, const Peer& peer)
    {
        const bool ok = peer.hash == ep.contract.contract_hash;
        std::string line;
        if (ok) {
            line = label_(ep) + ": contract verified with peer " + version_(peer.version);
        } else {
            const uint16_t local = ep.contract.version;
            line = label_(ep) + ": contract mismatch - local " + version_(local)
                 + " (" + std::string(ep.contract.contract_hash).substr(0, 8) + "), peer "
                 + version_(peer.version) + " (" + peer.hash.substr(0, 8) + ")";
            if (local != 0 && peer.version != 0 && local != peer.version)
                line += peer.version < local ? ", peer is older" : ", peer is newer";
            line += "; data exchange blocked";
        }
        {
            std::lock_guard<std::mutex> lk(mu_);
            ep.problem = ok ? std::string() : line;
        }
        ep.verified = ok;
        log_(line);
    }

    void log_(const std::string& line)
    {
        LogHandler h;
        { std::lock_guard<std::mutex> lk(mu_); h = logHandler_; }
        if (h) h(line);
    }

    std::shared_ptr<yazit::IChannel> channel_;
    std::mutex mu_;
    std::vector<Endpoint*> endpoints_;
    std::map<uint16_t, Endpoint*> routes_;
    std::map<std::string, Peer> peers_;  // peer handshakes received on this connection
    StateHandler stateHandler_;
    LogHandler logHandler_ = [](const std::string& line) { std::cerr << "[yazit] " << line << '\\n'; };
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
# Template: {Server}_{Client}_{Service}.cpp
# ---------------------------------------------------------------------------

_SERVICE_CPP = """\
#include "{{ class_name }}.hpp"
#include "Serializer.hpp"

#include <utility>

// ---------------------------------------------------------------------------

{{ class_name }}::{{ class_name }}(
    std::shared_ptr<ServiceLink> link,
    I{{ class_name }}Receiver& receiver)
    : link_(std::move(link))
    , receiver_(receiver)
{
    endpoint_.contract = {kInterfaceName, kServiceName, kInterfaceVersion, kContractHash};
    endpoint_.incoming_ids = { {% for msg in incoming_messages %}k{{ msg.name }}Id{{ ", " if not loop.last }}{% endfor %} };
    endpoint_.on_message = [this](uint16_t t, const std::vector<uint8_t>& d) {
        handleMessage_(t, d);
    };
    link_->attach(&endpoint_);
}

{{ class_name }}::~{{ class_name }}()
{
    link_->detach(&endpoint_);
}

// --- Outgoing messages ---

{% for msg in outgoing_messages %}
bool {{ class_name }}::send{{ msg.name }}({{ msg.params | join(", ") }})
{
    if (!link_->ready(endpoint_, "send{{ msg.name }}"))
        return false;
    std::vector<uint8_t> payload;
    {% for p in msg.raw_params %}
    {{ p | serialize_expr }}
    {% endfor %}
    return link_->send(k{{ msg.name }}Id, payload);
}

{% endfor %}
// --- Incoming message dispatch ---

// Called by the link for this service's message ids once the contract is verified.
void {{ class_name }}::handleMessage_(uint16_t msg_type, const std::vector<uint8_t>& data)
{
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
    // One channel per peer component. Wrap it in a ServiceLink; every service
    // that talks to that peer attaches to the same link (they share the channel).
    // Use TcpClientChannel / TcpServerChannel or your own yazit::IChannel.
{% for remote, svcs in services | groupby("remote_name") %}
    {% set n = loop.index %}

    // --- {{ remote }} ---
    // auto channel_{{ n }} = std::make_shared<yazit::TcpClientChannel>("127.0.0.1", PORT);
    // channel_{{ n }}->setReconnectInterval(std::chrono::seconds(2));
    //   or: auto channel_{{ n }} = std::make_shared<yazit::TcpServerChannel>(PORT);
    // auto link_{{ n }} = std::make_shared<ServiceLink>(channel_{{ n }});
    {% for svc in svcs %}
    // My{{ svc.class_name }}Receiver receiver_{{ n }}_{{ loop.index }};
    // {{ svc.class_name }} svc_{{ n }}_{{ loop.index }}(link_{{ n }}, receiver_{{ n }}_{{ loop.index }});  // v{{ svc.version }}, hash {{ svc.contract_hash[:8] }}
    {% endfor %}
    // channel_{{ n }}->open();
    {% for svc in svcs %}
    {% set i = loop.index %}
    {% for msg in svc.outgoing_messages %}
    // svc_{{ n }}_{{ i }}.send{{ msg.name }}(/* args */);  // false until the contract is verified
    {% endfor %}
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
    files[f"{prefix}/ServiceLink.hpp"] = _LINK_HPP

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
