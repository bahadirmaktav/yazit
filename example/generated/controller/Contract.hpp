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
