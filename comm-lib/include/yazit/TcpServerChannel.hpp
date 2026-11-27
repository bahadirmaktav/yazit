#pragma once

#include "IChannel.hpp"
#include "Platform.hpp"
#include <atomic>
#include <mutex>
#include <thread>

namespace yazit {

/// IChannel implementation that listens on a port and accepts one TCP client at a time.
/// open() is non-blocking — accept() runs on a background thread.
/// Usage is symmetric with TcpClientChannel.
class TcpServerChannel : public IChannel {
public:
    explicit TcpServerChannel(uint16_t port);
    ~TcpServerChannel() override;

    TcpServerChannel(const TcpServerChannel&) = delete;
    TcpServerChannel& operator=(const TcpServerChannel&) = delete;

    void setMessageHandler(MessageHandler handler) override;
    void setStateHandler(StateHandler handler) override;
    void setConnectedHandler(ConnectedHandler handler) override;
    void setReconnectInterval(std::chrono::milliseconds interval) override;

    bool open() override;
    void close() override;

    ChannelState state() const override;
    bool send(uint16_t type, const std::vector<uint8_t>& payload) override;

private:
    void workerLoop();
    bool createListenSocket();
    void recvLoop(SocketHandle clientSock);
    void setState(ChannelState s);
    void notifyConnected();

    uint16_t port_;

    std::atomic<ChannelState> state_{ChannelState::Idle};
    std::atomic<bool>         stopRequested_{false};
    std::chrono::milliseconds reconnectInterval_{0};

    MessageHandler msgHandler_;
    StateHandler   stateHandler_;
    ConnectedHandler connectedHandler_;
    std::mutex     handlerMu_;

    SocketHandle listenSock_{kInvalidSocket};
    SocketHandle clientSock_{kInvalidSocket};
    std::mutex   sockMu_;

    std::thread workerThread_;
};

} // namespace yazit
