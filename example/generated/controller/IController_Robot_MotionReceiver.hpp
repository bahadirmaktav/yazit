#pragma once

#include <array>
#include <cstdint>

#include "Types.hpp"

class IController_Robot_MotionReceiver {
public:
    virtual ~IController_Robot_MotionReceiver() = default;

    virtual void onReportPosition(float x, float y) = 0;
    virtual void onReportStatus(uint8_t code) = 0;
    virtual void onReportTelemetry(const RobotTelemetry& telemetry) = 0;
    virtual void onReportSensorIds(const std::array<uint8_t, 4>& sensor_ids) = 0;
};
