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
    std::cerr << "[yazit] " << line << '\n';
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
