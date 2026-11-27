#pragma once

#ifdef _WIN32
#  ifndef WIN32_LEAN_AND_MEAN
#    define WIN32_LEAN_AND_MEAN
#  endif
#  include <winsock2.h>
#  include <ws2tcpip.h>
   using SocketHandle = SOCKET;
   inline constexpr SocketHandle kInvalidSocket = INVALID_SOCKET;
#else
#  include <sys/socket.h>
#  include <arpa/inet.h>
#  include <netdb.h>
#  include <unistd.h>
#  include <netinet/in.h>
   using SocketHandle = int;
   inline constexpr SocketHandle kInvalidSocket = -1;
#endif
