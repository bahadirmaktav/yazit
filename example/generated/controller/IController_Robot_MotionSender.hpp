#pragma once

#include <vector>

#include "Types.hpp"

class IController_Robot_MotionSender {
public:
    virtual ~IController_Robot_MotionSender() = default;

    virtual void sendSetVelocity(float vx, float vy) = 0;
    virtual void sendSetDriveMode(const DriveMode& mode) = 0;
    virtual void sendStop() = 0;
    virtual void sendSetWaypoints(const std::vector<float>& waypoints) = 0;
};
