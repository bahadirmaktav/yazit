#pragma once
#include "Types.hpp"
#include <array>
#include <cstdint>
#include <string>
#include <vector>

// Implement this interface to handle messages received from the remote side.
class IController_Robot_MotionReceiver {
public:
    virtual ~IController_Robot_MotionReceiver() = default;

    // Incoming message callbacks — called from the receive thread
    virtual void onReportPosition(float x, float y) = 0;
    virtual void onReportStatus(uint8_t code) = 0;
    virtual void onReportTelemetry(const RobotTelemetry& telemetry) = 0;
    virtual void onReportSensorIds(const std::array<uint8_t, 4>& sensor_ids) = 0;
};