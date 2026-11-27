#pragma once
#include "Types.hpp"
#include <array>
#include <cstdint>
#include <string>
#include <vector>

// Pure virtual interface for messages sent to the remote side.
// Mock this interface in unit tests to verify outgoing messages with EXPECT_CALL.
class IController_Robot_MotionSender {
public:
    virtual ~IController_Robot_MotionSender() = default;

    // Outgoing message interface
    virtual void sendSetVelocity(float vx, float vy) = 0;
    virtual void sendSetDriveMode(const DriveMode& mode) = 0;
    virtual void sendStop() = 0;
    virtual void sendSetWaypoints(const std::vector<float>& waypoints) = 0;
};