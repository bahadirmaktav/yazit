#pragma once

#include <array>
#include <cstdint>
#include <cstring>
#include <type_traits>
#include <vector>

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
        for (int i = static_cast<int>(sizeof(T)) - 1; i >= 0; --i) {
            v.push_back(static_cast<uint8_t>((uval >> (i * 8)) & 0xFF));
        }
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
        for (size_t i = 0; i < sizeof(T); ++i) {
            val |= static_cast<U>(data[off + i]) << ((sizeof(T) - 1 - i) * 8);
        }
        return static_cast<T>(val);
    }
}
