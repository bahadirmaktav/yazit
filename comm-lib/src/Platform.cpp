#ifdef _WIN32

#ifndef WIN32_LEAN_AND_MEAN
#  define WIN32_LEAN_AND_MEAN
#endif
#include <winsock2.h>

// Winsock'u program başlangıcında otomatik initialize eder.
// WSAStartup/WSACleanup çifti statik nesne ömrüyle yönetilir.
namespace {

struct WsaGuard {
    WsaGuard()  { WSADATA d; WSAStartup(MAKEWORD(2, 2), &d); }
    ~WsaGuard() { WSACleanup(); }
} g_wsaGuard;

} // namespace

#endif // _WIN32
