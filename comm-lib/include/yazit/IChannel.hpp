#pragma once

#include <chrono>
#include <cstdint>
#include <functional>
#include <vector>

namespace yazit {

enum class ChannelState { Idle, Connecting, Connected, Disconnected };

/// Transport-agnostic communication channel interface.
/// Generated service code programs against this interface exclusively.
/// Bundled implementations: TcpClientChannel, TcpServerChannel (target yazit-comm).
///
/// To use another transport library, implement this interface and link only the
/// header-only yazit-channel target. A replacement must:
///   - deliver each received message as (msg_type, payload) through the message handler,
///     possibly from its own worker thread;
///   - make send() safe to call concurrently with the receive path;
///   - call the connected handler once each time a connection is established;
///   - own the framing: both peers must agree on it. The bundled TCP channels (and the
///     Yazit test agent) use [msg_type u16 BE][payload_size u32 BE][payload].
class IChannel {
public:
    using MessageHandler = std::function<void(uint16_t, const std::vector<uint8_t>&)>;
    using StateHandler   = std::function<void(ChannelState)>;
    using ConnectedHandler = std::function<void()>;

    virtual ~IChannel() = default;

    /// Set before open() — called from the worker thread on each received message.
    virtual void setMessageHandler(MessageHandler handler) = 0;

    /// Set before open() — called from the worker thread on every state transition.
    virtual void setStateHandler(StateHandler handler) = 0;

    /// Set before open() — called from the worker thread each time a connection is
    /// established, before the first message of that connection is delivered.
    /// send() may be used inside it. Generated services use it for the interface handshake.
    virtual void setConnectedHandler(ConnectedHandler handler) = 0;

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

} // namespace yazit
