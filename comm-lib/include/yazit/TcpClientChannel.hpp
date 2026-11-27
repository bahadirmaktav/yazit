#pragma once

#include "IChannel.hpp"
#include "Platform.hpp"
#include <atomic>
#include <mutex>
#include <string>
#include <thread>

namespace yazit {

/// IChannel implementation that connects to a remote host:port as a TCP client.
/// open() is non-blocking — connection happens on a background thread.
class TcpClientChannel : public IChannel {
public:
    TcpClientChannel(std::string host, uint16_t port);
    ~TcpClientChannel() override;

    TcpClientChannel(const TcpClientChannel&) = delete;
    TcpClientChannel& operator=(const TcpClientChannel&) = delete;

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
    SocketHandle tryConnect();
    void recvLoop(SocketHandle sock);
    void setState(ChannelState s);
    void notifyConnected();

    std::string host_;
    uint16_t    port_;

    std::atomic<ChannelState> state_{ChannelState::Idle};
    std::atomic<bool>         stopRequested_{false};
    std::chrono::milliseconds reconnectInterval_{0};

    MessageHandler msgHandler_;
    StateHandler   stateHandler_;
    ConnectedHandler connectedHandler_;
    std::mutex     handlerMu_;

    SocketHandle connectedSock_{kInvalidSocket};
    std::mutex   sockMu_;

    std::thread workerThread_;
};

} // namespace yazit
