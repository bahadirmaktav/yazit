#include "Controller_Robot_Motion.hpp"

#include "Serializer.hpp"

Controller_Robot_Motion::Controller_Robot_Motion(
    std::shared_ptr<yazit::IChannel> channel,
    IController_Robot_MotionReceiver& receiver)
    : channel_(std::move(channel)), receiver_(receiver)
{
    channel_->setMessageHandler([this](uint16_t t, const std::vector<uint8_t>& d) { handleRawMessage_(t, d); });
}

void Controller_Robot_Motion::sendSetVelocity(float vx, float vy)
{
    std::vector<uint8_t> payload;
    write_be(payload, vx);
    write_be(payload, vy);
    channel_->send(kSetVelocityId, payload);
}

void Controller_Robot_Motion::sendSetDriveMode(const DriveMode& mode)
{
    std::vector<uint8_t> payload;
    write_be(payload, static_cast<uint8_t>(mode));
    channel_->send(kSetDriveModeId, payload);
}

void Controller_Robot_Motion::sendStop()
{
    std::vector<uint8_t> payload;
    channel_->send(kStopId, payload);
}

void Controller_Robot_Motion::sendSetWaypoints(const std::vector<float>& waypoints)
{
    std::vector<uint8_t> payload;
    write_be(payload, static_cast<uint32_t>(waypoints.size()));
    for (const auto& elem : waypoints) {
        write_be(payload, elem);
    }
    channel_->send(kSetWaypointsId, payload);
}

void Controller_Robot_Motion::handleRawMessage_(uint16_t msg_type, const std::vector<uint8_t>& data)
{
    size_t off = 0;
    switch (msg_type) {
    case kReportPositionId: {
        float x = read_be<float>(data, off); off += sizeof(float);
        float y = read_be<float>(data, off); off += sizeof(float);
        receiver_.onReportPosition(x, y);
        break;
    }
    case kReportStatusId: {
        uint8_t code = read_be<uint8_t>(data, off); off += sizeof(uint8_t);
        receiver_.onReportStatus(code);
        break;
    }
    case kReportTelemetryId: {
        RobotTelemetry telemetry = read_RobotTelemetry(data, off);
        receiver_.onReportTelemetry(telemetry);
        break;
    }
    case kReportSensorIdsId: {
        std::array<uint8_t, 4> sensor_ids;
        for (auto& elem : sensor_ids) { elem = read_be<uint8_t>(data, off); off += sizeof(uint8_t); }
        receiver_.onReportSensorIds(sensor_ids);
        break;
    }
    default:
        break;
    }
}
