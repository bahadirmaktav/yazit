#pragma once

#include <array>
#include <cstdint>
#include <string>
#include <vector>
#include "Serializer.hpp"

enum class DriveMode : uint8_t {
    IDLE = 0,
    FORWARD = 1,
    REVERSE = 2,
    ROTATE = 3
};
enum class FaultCode : uint8_t {
    NONE = 0,
    OVERCURRENT = 1,
    OVERHEAT = 2,
    ENCODER_FAIL = 3
};
struct MotorFlags {
    uint8_t raw = 0;

    bool enabled() const noexcept { return static_cast<bool>((raw >> 0) & 1u); }
    void setEnabled(bool v) noexcept { raw = static_cast<uint8_t>((raw & ~(uint8_t(1u) << 0)) | (uint8_t(v) << 0)); }

    bool stalled() const noexcept { return static_cast<bool>((raw >> 1) & 1u); }
    void setStalled(bool v) noexcept { raw = static_cast<uint8_t>((raw & ~(uint8_t(1u) << 1)) | (uint8_t(v) << 1)); }

    bool overheated() const noexcept { return static_cast<bool>((raw >> 2) & 1u); }
    void setOverheated(bool v) noexcept { raw = static_cast<uint8_t>((raw & ~(uint8_t(1u) << 2)) | (uint8_t(v) << 2)); }

    bool reversed() const noexcept { return static_cast<bool>((raw >> 3) & 1u); }
    void setReversed(bool v) noexcept { raw = static_cast<uint8_t>((raw & ~(uint8_t(1u) << 3)) | (uint8_t(v) << 3)); }
};

inline void write_be(std::vector<uint8_t>& v, const MotorFlags& bf)
{
    write_be(v, bf.raw);
}

inline MotorFlags read_MotorFlags(const std::vector<uint8_t>& data, size_t& off)
{
    MotorFlags bf;
    bf.raw = read_be<uint8_t>(data, off);
    return bf;
}

struct Vec2 {
    float x;
    float y;
};

inline void write_be(std::vector<uint8_t>& v, const Vec2& s)
{
    write_be(v, s.x);
    write_be(v, s.y);
}

inline Vec2 read_Vec2(const std::vector<uint8_t>& data, size_t& off)
{
    Vec2 s{};
    s.x = read_be<float>(data, off);
    s.y = read_be<float>(data, off);
    return s;
}

struct MotorState {
    float rpm;
    uint16_t current_ma;
    DriveMode mode;
    MotorFlags flags;
};

inline void write_be(std::vector<uint8_t>& v, const MotorState& s)
{
    write_be(v, s.rpm);
    write_be(v, s.current_ma);
    write_be(v, static_cast<uint8_t>(s.mode));
    write_be(v, s.flags);
}

inline MotorState read_MotorState(const std::vector<uint8_t>& data, size_t& off)
{
    MotorState s{};
    s.rpm = read_be<float>(data, off);
    s.current_ma = read_be<uint16_t>(data, off);
    s.mode = static_cast<DriveMode>(read_be<uint8_t>(data, off));
    s.flags = read_MotorFlags(data, off);
    return s;
}

struct RobotTelemetry {
    Vec2 position;
    MotorState left_motor;
    MotorState right_motor;
    FaultCode fault;
    uint32_t uptime_ms;
};

inline void write_be(std::vector<uint8_t>& v, const RobotTelemetry& s)
{
    write_be(v, s.position);
    write_be(v, s.left_motor);
    write_be(v, s.right_motor);
    write_be(v, static_cast<uint8_t>(s.fault));
    write_be(v, s.uptime_ms);
}

inline RobotTelemetry read_RobotTelemetry(const std::vector<uint8_t>& data, size_t& off)
{
    RobotTelemetry s{};
    s.position = read_Vec2(data, off);
    s.left_motor = read_MotorState(data, off);
    s.right_motor = read_MotorState(data, off);
    s.fault = static_cast<FaultCode>(read_be<uint8_t>(data, off));
    s.uptime_ms = read_be<uint32_t>(data, off);
    return s;
}

