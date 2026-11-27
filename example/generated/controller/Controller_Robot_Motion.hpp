#pragma once

#include "IController_Robot_MotionSender.hpp"
#include "IController_Robot_MotionReceiver.hpp"
#include <yazit/IChannel.hpp>
#include <array>
#include <atomic>
#include <cstdint>
#include <cstring>
#include <memory>
#include <string>
#include <vector>

class Controller_Robot_Motion : public IController_Robot_MotionSender {
public:
    Controller_Robot_Motion(std::shared_ptr<yazit::IChannel> channel,
                     IController_Robot_MotionReceiver& receiver);

    // Outgoing messages — call these to send data to the remote side
    void sendSetVelocity(float vx, float vy) override;
    void sendSetDriveMode(const DriveMode& mode) override;
    void sendStop() override;
    void sendSetWaypoints(const std::vector<float>& waypoints) override;

    // True once the peer's interface handshake matched. Until then send*() sends
    // nothing and incoming messages are dropped.
    bool isPeerCompatible() const { return peerCompatible_.load(); }

private:
    void handleRawMessage_(uint16_t msg_type, const std::vector<uint8_t>& data);
    void sendHandshake_();
    void handleHandshake_(const std::vector<uint8_t>& data);

    std::shared_ptr<yazit::IChannel> channel_;
    IController_Robot_MotionReceiver& receiver_;
    std::atomic<bool> peerCompatible_{false};

    // Interface handshake: both sides send it on every connect.
    //   uint32 interface_id, uint32 sender_id, uint32 version, uint64 contract_hash
    static constexpr uint16_t kHandshakeId = 0xFF00;
    static constexpr uint32_t kInterfaceId = 1;
    static constexpr const char* kInterfaceName = "Motion";
    static constexpr uint32_t kLocalComponentId = 1;
    static constexpr uint32_t kRemoteComponentId = 2;
    static constexpr const char* kRemoteComponentName = "Robot";
    static constexpr uint32_t kInterfaceVersion = 0;  // 0 = generated from unsaved changes
    static constexpr uint64_t kContractHash = 0xb927272048d6735cULL;  // first 8 bytes of the contract sha256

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