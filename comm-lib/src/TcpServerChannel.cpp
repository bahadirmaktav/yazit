#include "yazit/TcpServerChannel.hpp"
#include "TcpFraming.hpp"

#include <stdexcept>
#include <string>

#ifdef _WIN32
#  include <winsock2.h>
#  include <ws2tcpip.h>
#else
#  include <sys/socket.h>
#  include <netinet/in.h>
#  include <unistd.h>
#endif

namespace yazit {

TcpServerChannel::TcpServerChannel(uint16_t port)
    : port_(port)
{}

TcpServerChannel::~TcpServerChannel()
{
    close();
}

void TcpServerChannel::setMessageHandler(MessageHandler handler)
{
    std::lock_guard lk(handlerMu_);
    msgHandler_ = std::move(handler);
}

void TcpServerChannel::setStateHandler(StateHandler handler)
{
    std::lock_guard lk(handlerMu_);
    stateHandler_ = std::move(handler);
}

void TcpServerChannel::setConnectedHandler(ConnectedHandler handler)
{
    std::lock_guard lk(handlerMu_);
    connectedHandler_ = std::move(handler);
}

void TcpServerChannel::setReconnectInterval(std::chrono::milliseconds interval)
{
    reconnectInterval_ = interval;
}

bool TcpServerChannel::open()
{
    if (state_.load() != ChannelState::Idle) return false;
    stopRequested_ = false;
    workerThread_ = std::thread(&TcpServerChannel::workerLoop, this);
    return true;
}

void TcpServerChannel::close()
{
    stopRequested_ = true;
    {
        std::lock_guard lk(sockMu_);
        if (clientSock_ != kInvalidSocket) {
            detail::closeSocket(clientSock_);
            clientSock_ = kInvalidSocket;
        }
        if (listenSock_ != kInvalidSocket) {
            detail::closeSocket(listenSock_);
            listenSock_ = kInvalidSocket;
        }
    }
    if (workerThread_.joinable()) workerThread_.join();
    state_ = ChannelState::Idle;
}

ChannelState TcpServerChannel::state() const
{
    return state_.load();
}

bool TcpServerChannel::send(uint16_t type, const std::vector<uint8_t>& payload)
{
    std::lock_guard lk(sockMu_);
    if (clientSock_ == kInvalidSocket) return false;
    return detail::sendFrame(clientSock_, type, payload);
}

// ---------------------------------------------------------------------------

void TcpServerChannel::setState(ChannelState s)
{
    state_.store(s);
    StateHandler h;
    { std::lock_guard lk(handlerMu_); h = stateHandler_; }
    if (h) h(s);
}

void TcpServerChannel::notifyConnected()
{
    ConnectedHandler h;
    { std::lock_guard lk(handlerMu_); h = connectedHandler_; }
    if (h) h();
}

bool TcpServerChannel::createListenSocket()
{
    SocketHandle sock = ::socket(AF_INET, SOCK_STREAM, 0);
    if (sock == kInvalidSocket) return false;

    int opt = 1;
#ifdef _WIN32
    ::setsockopt(sock, SOL_SOCKET, SO_REUSEADDR,
                 reinterpret_cast<const char*>(&opt), sizeof(opt));
#else
    ::setsockopt(sock, SOL_SOCKET, SO_REUSEADDR, &opt, sizeof(opt));
#endif

    sockaddr_in addr{};
    addr.sin_family      = AF_INET;
    addr.sin_addr.s_addr = INADDR_ANY;
    addr.sin_port        = htons(port_);

    if (::bind(sock, reinterpret_cast<sockaddr*>(&addr), sizeof(addr)) != 0 ||
        ::listen(sock, 16) != 0)
    {
        detail::closeSocket(sock);
        return false;
    }

    std::lock_guard lk(sockMu_);
    listenSock_ = sock;
    return true;
}

void TcpServerChannel::recvLoop(SocketHandle sock)
{
    uint8_t header[detail::kHeaderSize];

    while (!stopRequested_) {
        if (!detail::recvExact(sock, header, detail::kHeaderSize)) break;

        const uint16_t type =
            (static_cast<uint16_t>(header[0]) << 8) | header[1];
        const uint32_t size =
            (static_cast<uint32_t>(header[2]) << 24) |
            (static_cast<uint32_t>(header[3]) << 16) |
            (static_cast<uint32_t>(header[4]) <<  8) |
             static_cast<uint32_t>(header[5]);

        std::vector<uint8_t> payload(size);
        if (size > 0 && !detail::recvExact(sock, payload.data(), size)) break;

        MessageHandler h;
        { std::lock_guard lk(handlerMu_); h = msgHandler_; }
        if (h) h(type, payload);
    }
}

void TcpServerChannel::workerLoop()
{
    if (!createListenSocket()) {
        setState(ChannelState::Disconnected);
        return;
    }

    while (!stopRequested_) {
        setState(ChannelState::Connecting);

        sockaddr_in clientAddr{};
        socklen_t   addrLen = sizeof(clientAddr);

        SocketHandle client;
        {
            // Read listen socket under lock to guard against close()
            std::lock_guard lk(sockMu_);
            if (listenSock_ == kInvalidSocket) break;
            client = kInvalidSocket; // accept called outside lock below
        }

        client = ::accept(listenSock_,
                          reinterpret_cast<sockaddr*>(&clientAddr), &addrLen);

        if (client == kInvalidSocket || stopRequested_) break;

        {
            std::lock_guard lk(sockMu_);
            clientSock_ = client;
        }
        setState(ChannelState::Connected);
        notifyConnected();

        recvLoop(client);

        {
            std::lock_guard lk(sockMu_);
            if (clientSock_ != kInvalidSocket) {
                detail::closeSocket(clientSock_);
                clientSock_ = kInvalidSocket;
            }
        }

        if (stopRequested_) break;

        setState(ChannelState::Disconnected);

        if (reconnectInterval_.count() > 0)
            std::this_thread::sleep_for(reconnectInterval_);
        else
            break;
    }

    std::lock_guard lk(sockMu_);
    if (listenSock_ != kInvalidSocket) {
        detail::closeSocket(listenSock_);
        listenSock_ = kInvalidSocket;
    }
}

} // namespace yazit
