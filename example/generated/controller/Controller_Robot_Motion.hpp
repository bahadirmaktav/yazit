#pragma once

#include <yazit/IChannel.hpp>

#include <memory>
#include <vector>

#include "IController_Robot_MotionReceiver.hpp"
#include "IController_Robot_MotionSender.hpp"

class Controller_Robot_Motion : public IController_Robot_MotionSender {
public:
    Controller_Robot_Motion(std::shared_ptr<yazit::IChannel> channel, IController_Robot_MotionReceiver& receiver);

    void sendSetVelocity(float vx, float vy) override;
    void sendSetDriveMode(const DriveMode& mode) override;
    void sendStop() override;
    void sendSetWaypoints(const std::vector<float>& waypoints) override;

private:
    void handleRawMessage_(uint16_t msg_type, const std::vector<uint8_t>& data);

    std::shared_ptr<yazit::IChannel> channel_;
    IController_Robot_MotionReceiver& receiver_;

    static constexpr uint16_t kSetVelocityId = 1;
    static constexpr uint16_t kSetDriveModeId = 2;
    static constexpr uint16_t kStopId = 3;
    static constexpr uint16_t kSetWaypointsId = 4;
    static constexpr uint16_t kReportPositionId = 5;
    static constexpr uint16_t kReportStatusId = 6;
    static constexpr uint16_t kReportTelemetryId = 7;
    static constexpr uint16_t kReportSensorIdsId = 8;
};
