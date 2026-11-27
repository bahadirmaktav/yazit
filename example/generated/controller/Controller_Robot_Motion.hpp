#pragma once

#include "ServiceLink.hpp"
#include "IController_Robot_MotionSender.hpp"
#include "IController_Robot_MotionReceiver.hpp"
#include <array>
#include <cstdint>
#include <memory>
#include <string>
#include <vector>

class Controller_Robot_Motion : public IController_Robot_MotionSender {
public:
    // Interface contract this code was generated from. It is sent to the peer
    // when the channel connects (see ServiceLink.hpp); data is exchanged only
    // when both sides carry the same contract hash.
    static constexpr const char* kLocalComponent   = "Controller";
    static constexpr const char* kRemoteComponent  = "Robot";
    static constexpr const char* kInterfaceName    = "Motion";
    static constexpr const char* kServiceName      = "Motion";
    static constexpr uint16_t    kInterfaceVersion = 1;  // 0 = unsaved draft
    static constexpr const char* kContractHash     = "b927272048d6735cfeb55fa8c476148e9b3a754eec0b065e21e1ac8ae57148e9";

    // link: the ServiceLink of the channel that connects to Robot.
    // Every service talking over that channel attaches to the same link.
    Controller_Robot_Motion(std::shared_ptr<ServiceLink> link,
                     IController_Robot_MotionReceiver& receiver);
    ~Controller_Robot_Motion() override;

    Controller_Robot_Motion(const Controller_Robot_Motion&) = delete;
    Controller_Robot_Motion& operator=(const Controller_Robot_Motion&) = delete;

    // True once the peer's handshake carried the same contract hash.
    bool contractVerified() const { return endpoint_.verified.load(); }

    // Outgoing messages — call these to send data to the remote side.
    // They return false (and log the reason) until the contract is verified.
    bool sendSetVelocity(float vx, float vy) override;
    bool sendSetDriveMode(const DriveMode& mode) override;
    bool sendStop() override;
    bool sendSetWaypoints(const std::vector<float>& waypoints) override;

private:
    void handleMessage_(uint16_t msg_type, const std::vector<uint8_t>& data);

    std::shared_ptr<ServiceLink> link_;
    IController_Robot_MotionReceiver& receiver_;
    ServiceLink::Endpoint endpoint_;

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