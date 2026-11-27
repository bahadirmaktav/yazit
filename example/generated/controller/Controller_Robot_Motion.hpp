#pragma once

#include "Handshake.hpp"
#include "IController_Robot_MotionSender.hpp"
#include "IController_Robot_MotionReceiver.hpp"
#include <yazit/IChannel.hpp>
#include <array>
#include <atomic>
#include <cstdint>
#include <cstring>
#include <functional>
#include <memory>
#include <mutex>
#include <string>
#include <vector>

class Controller_Robot_Motion : public IController_Robot_MotionSender {
public:
    // Interface contract this code was generated from. The service sends it to
    // the peer right after the channel connects (see Handshake.hpp); data is
    // exchanged only when both sides carry the same contract hash.
    static constexpr const char* kLocalComponent       = "Controller";
    static constexpr const char* kRemoteComponent      = "Robot";
    static constexpr const char* kInterfaceName        = "Motion";
    static constexpr const char* kServiceName          = "Motion";
    static constexpr uint16_t    kInterfaceVersion     = 1;  // 0 = unsaved draft
    static constexpr const char* kInterfaceVersionDate = "2026-11-27T00:00:00Z";  // UTC, empty for a draft
    static constexpr const char* kContractHash         = "b927272048d6735cfeb55fa8c476148e9b3a754eec0b065e21e1ac8ae57148e9";

    using StateHandler     = yazit::IChannel::StateHandler;
    using HandshakeHandler = std::function<void(HandshakeState, const HandshakeInfo& peer)>;

    Controller_Robot_Motion(std::shared_ptr<yazit::IChannel> channel,
                     IController_Robot_MotionReceiver& receiver);

    // The service owns the channel's state handler (it starts the handshake on
    // Connected). Register your own state callback here, not on the channel.
    void setStateHandler(StateHandler handler);
    // Called when the peer's handshake arrives (Verified or Mismatch).
    void setHandshakeHandler(HandshakeHandler handler);
    // Receives every handshake / rejection log line. Default: std::cerr.
    void setLogHandler(HandshakeLogHandler handler);

    HandshakeState handshakeState() const { return handshake_.load(); }
    HandshakeInfo localHandshake() const;
    HandshakeInfo peerHandshake() const;

    // Outgoing messages — call these to send data to the remote side.
    // They return false (and log the reason) until the handshake is verified.
    bool sendSetVelocity(float vx, float vy) override;
    bool sendSetDriveMode(const DriveMode& mode) override;
    bool sendStop() override;
    bool sendSetWaypoints(const std::vector<float>& waypoints) override;

private:
    void handleRawMessage_(uint16_t msg_type, const std::vector<uint8_t>& data);
    void onChannelState_(yazit::ChannelState state);
    void onHandshake_(const std::vector<uint8_t>& data);
    bool ready_(const std::string& action);
    void log_(const std::string& line);

    std::shared_ptr<yazit::IChannel> channel_;
    IController_Robot_MotionReceiver& receiver_;

    std::atomic<HandshakeState> handshake_{HandshakeState::Pending};
    mutable std::mutex mu_;
    StateHandler stateHandler_;
    HandshakeHandler handshakeHandler_;
    HandshakeLogHandler logHandler_ = default_handshake_log;
    HandshakeInfo peer_;
    std::string mismatch_;

    // Message type identifiers used in the framing header
    static constexpr uint16_t kSetVelocityId = 1;
    static constexpr uint16_t kSetDriveModeId = 2;
    static constexpr uint16_t kStopId = 3;
    static constexpr uint16_t kSetWaypointsId = 4;
    static constexpr uint16_t kReportPositionId = 5;
    static constexpr uint16_t kReportStatusId = 6;
    static constexpr uint16_t kReportTelemetryId = 7;
    static constexpr uint16_t kReportSensorIdsId = 8;
};