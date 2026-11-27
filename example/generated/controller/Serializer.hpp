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
