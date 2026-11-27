#include "yazit/TcpClientChannel.hpp"
#include "TcpFraming.hpp"

#include <string>

#ifdef _WIN32
#  include <winsock2.h>
#  include <ws2tcpip.h>
#else
#  include <sys/socket.h>
#  include <arpa/inet.h>
#  include <netdb.h>
#  include <unistd.h>
#endif

namespace yazit {

TcpClientChannel::TcpClientChannel(std::string host, uint16_t port)
    : host_(std::move(host))
    , port_(port)
{}

TcpClientChannel::~TcpClientChannel()
{
    close();
}

void TcpClientChannel::setMessageHandler(MessageHandler handler)
{
    std::lock_guard lk(handlerMu_);
    msgHandler_ = std::move(handler);
}

void TcpClientChannel::setStateHandler(StateHandler handler)
{
    std::lock_guard lk(handlerMu_);
    stateHandler_ = std::move(handler);
}

void TcpClientChannel::setConnectedHandler(ConnectedHandler handler)
{
    std::lock_guard lk(handlerMu_);
    connectedHandler_ = std::move(handler);
}

void TcpClientChannel::setReconnectInterval(std::chrono::milliseconds interval)
{
    reconnectInterval_ = interval;
}

bool TcpClientChannel::open()
{
    if (state_.load() != ChannelState::Idle) return false;
    stopRequested_ = false;
    workerThread_ = std::thread(&TcpClientChannel::workerLoop, this);
    return true;
}

void TcpClientChannel::close()
{
    stopRequested_ = true;
    {
        std::lock_guard lk(sockMu_);
        if (connectedSock_ != kInvalidSocket) {
            detail::closeSocket(connectedSock_);
            connectedSock_ = kInvalidSocket;
        }
    }
    if (workerThread_.joinable()) workerThread_.join();
    state_ = ChannelState::Idle;
}

ChannelState TcpClientChannel::state() const
{
    return state_.load();
}

bool TcpClientChannel::send(uint16_t type, const std::vector<uint8_t>& payload)
{
    std::lock_guard lk(sockMu_);
    if (connectedSock_ == kInvalidSocket) return false;
    return detail::sendFrame(connectedSock_, type, payload);
}

// ---------------------------------------------------------------------------

void TcpClientChannel::setState(ChannelState s)
{
    state_.store(s);
    StateHandler h;
    { std::lock_guard lk(handlerMu_); h = stateHandler_; }
    if (h) h(s);
}

void TcpClientChannel::notifyConnected()
{
    ConnectedHandler h;
    { std::lock_guard lk(handlerMu_); h = connectedHandler_; }
    if (h) h();
}

SocketHandle TcpClientChannel::tryConnect()
{
    struct addrinfo hints{};
    hints.ai_family   = AF_INET;
    hints.ai_socktype = SOCK_STREAM;

    struct addrinfo* res = nullptr;
    if (::getaddrinfo(host_.c_str(), std::to_string(port_).c_str(), &hints, &res) != 0)
        return kInvalidSocket;

    SocketHandle sock = ::socket(res->ai_family, res->ai_socktype, res->ai_protocol);
    if (sock == kInvalidSocket) {
        ::freeaddrinfo(res);
        return kInvalidSocket;
    }

    if (::connect(sock, res->ai_addr, static_cast<int>(res->ai_addrlen)) != 0) {
        ::freeaddrinfo(res);
        detail::closeSocket(sock);
        return kInvalidSocket;
    }

    ::freeaddrinfo(res);
    return sock;
}

void TcpClientChannel::recvLoop(SocketHandle sock)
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

void TcpClientChannel::workerLoop()
{
    while (!stopRequested_) {
        setState(ChannelState::Connecting);

        SocketHandle sock = tryConnect();

        if (sock == kInvalidSocket) {
            if (stopRequested_) break;
            if (reconnectInterval_.count() > 0) {
                std::this_thread::sleep_for(reconnectInterval_);
                continue;
            }
            setState(ChannelState::Disconnected);
            break;
        }

        {
            std::lock_guard lk(sockMu_);
            connectedSock_ = sock;
        }
        setState(ChannelState::Connected);
        notifyConnected();

        recvLoop(sock);

        {
            std::lock_guard lk(sockMu_);
            if (connectedSock_ != kInvalidSocket) {
                detail::closeSocket(connectedSock_);
                connectedSock_ = kInvalidSocket;
            }
        }

        if (stopRequested_) break;

        setState(ChannelState::Disconnected);

        if (reconnectInterval_.count() > 0)
            std::this_thread::sleep_for(reconnectInterval_);
        else
            break;
    }
}

} // namespace yazit
