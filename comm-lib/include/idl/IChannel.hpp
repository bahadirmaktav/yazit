#pragma once

#include <chrono>
#include <cstdint>
#include <functional>
#include <vector>

namespace idl {

enum class ChannelState { Idle, Connecting, Connected, Disconnected };

/// Transport-agnostic communication channel interface.
/// Generated service code programs against this interface exclusively.
/// Implementations: TcpClientChannel, TcpServerChannel.
class IChannel {
public:
    using MessageHandler = std::function<void(uint16_t, const std::vector<uint8_t>&)>;
    using StateHandler   = std::function<void(ChannelState)>;

    virtual ~IChannel() = default;

    /// Set before open() — called from the worker thread on each received message.
    virtual void setMessageHandler(MessageHandler handler) = 0;

    /// Set before open() — called from the worker thread on every state transition.
    virtual void setStateHandler(StateHandler handler) = 0;

    /// Interval between reconnect attempts. 0 = no automatic reconnect (default).
    /// Set before open().
    virtual void setReconnectInterval(std::chrono::milliseconds interval) = 0;

    /// Start the channel (non-blocking). Returns false if already open.
    /// TcpClientChannel: connects in background.
    /// TcpServerChannel: waits for incoming client in background.
    virtual bool open() = 0;

    /// Stop the channel, join the worker thread, reset state to Idle.
    virtual void close() = 0;

    /// Current connection state. Thread-safe.
    virtual ChannelState state() const = 0;

    /// Send a framed message. Returns false if not connected.
    /// Thread-safe — may be called concurrently with the receive path.
    virtual bool send(uint16_t type, const std::vector<uint8_t>& payload) = 0;
};

} // namespace idl
