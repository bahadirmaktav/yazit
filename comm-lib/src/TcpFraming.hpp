#pragma once

// Internal — not part of the public API.
// Shared TCP framing helpers used by TcpClientChannel and TcpServerChannel.

#include "yazit/Platform.hpp"
#include <cstdint>
#include <cstring>
#include <vector>

#ifdef _WIN32
#  include <winsock2.h>
#else
#  include <sys/socket.h>
#  include <unistd.h>
#endif

// Ensure Winsock is initialised before any socket call.
// inline variable (C++17) → exactly one instance across all TUs.
#ifdef _WIN32
namespace {
inline const bool g_wsaInit = [] {
    WSADATA d;
    return WSAStartup(MAKEWORD(2, 2), &d) == 0;
}();
}
#endif

namespace yazit::detail {

static constexpr size_t kHeaderSize = 6; // [type: 2B BE][size: 4B BE]

inline void closeSocket(SocketHandle s)
{
#ifdef _WIN32
    ::closesocket(s);
#else
    ::shutdown(s, SHUT_RDWR);
    ::close(s);
#endif
}

inline bool recvExact(SocketHandle sock, uint8_t* buf, size_t size)
{
    size_t received = 0;
    while (received < size) {
#ifdef _WIN32
        int n = ::recv(sock, reinterpret_cast<char*>(buf + received),
                       static_cast<int>(size - received), 0);
#else
        ssize_t n = ::recv(sock, buf + received, size - received, 0);
#endif
        if (n <= 0) return false;
        received += static_cast<size_t>(n);
    }
    return true;
}

inline bool sendFrame(SocketHandle sock, uint16_t type,
                      const std::vector<uint8_t>& payload)
{
    const auto size = static_cast<uint32_t>(payload.size());
    std::vector<uint8_t> frame(kHeaderSize + payload.size());
    frame[0] = static_cast<uint8_t>(type >> 8);
    frame[1] = static_cast<uint8_t>(type & 0xFF);
    frame[2] = static_cast<uint8_t>(size >> 24);
    frame[3] = static_cast<uint8_t>((size >> 16) & 0xFF);
    frame[4] = static_cast<uint8_t>((size >>  8) & 0xFF);
    frame[5] = static_cast<uint8_t>( size        & 0xFF);
    if (!payload.empty())
        std::memcpy(frame.data() + kHeaderSize, payload.data(), payload.size());
#ifdef _WIN32
    return ::send(sock, reinterpret_cast<const char*>(frame.data()),
                  static_cast<int>(frame.size()), 0) != SOCKET_ERROR;
#else
    return ::send(sock, frame.data(), frame.size(), MSG_NOSIGNAL) >= 0;
#endif
}

} // namespace yazit::detail
