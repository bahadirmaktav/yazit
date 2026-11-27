#include "Controller_Robot_Motion.hpp"
#include "Serializer.hpp"

#include <utility>

// ---------------------------------------------------------------------------

Controller_Robot_Motion::Controller_Robot_Motion(
    std::shared_ptr<ServiceLink> link,
    IController_Robot_MotionReceiver& receiver)
    : link_(std::move(link))
    , receiver_(receiver)
{
    endpoint_.contract = {kInterfaceName, kServiceName, kInterfaceVersion, kContractHash};
    endpoint_.incoming_ids = { kReportPositionId, kReportStatusId, kReportTelemetryId, kReportSensorIdsId };
    endpoint_.on_message = [this](uint16_t t, const std::vector<uint8_t>& d) {
        handleMessage_(t, d);
    };
    link_->attach(&endpoint_);
}

Controller_Robot_Motion::~Controller_Robot_Motion()
{
    link_->detach(&endpoint_);
}

// --- Outgoing messages ---

bool Controller_Robot_Motion::sendSetVelocity(float vx, float vy)
{
    if (!link_->ready(endpoint_, "sendSetVelocity"))
        return false;
    std::vector<uint8_t> payload;
    write_be(payload, vx);
    write_be(payload, vy);
    return link_->send(kSetVelocityId, payload);
}

bool Controller_Robot_Motion::sendSetDriveMode(const DriveMode& mode)
{
    if (!link_->ready(endpoint_, "sendSetDriveMode"))
        return false;
    std::vector<uint8_t> payload;
    write_be(payload, static_cast<uint8_t>(mode));
    return link_->send(kSetDriveModeId, payload);
}

bool Controller_Robot_Motion::sendStop()
{
    if (!link_->ready(endpoint_, "sendStop"))
        return false;
    std::vector<uint8_t> payload;
    return link_->send(kStopId, payload);
}

bool Controller_Robot_Motion::sendSetWaypoints(const std::vector<float>& waypoints)
{
    if (!link_->ready(endpoint_, "sendSetWaypoints"))
        return false;
    std::vector<uint8_t> payload;
    write_be(payload, static_cast<uint32_t>(waypoints.size()));
    for (const auto& _e : waypoints) write_be(payload, _e);
    return link_->send(kSetWaypointsId, payload);
}

// --- Incoming message dispatch ---

// Called by the link for this service's message ids once the contract is verified.
void Controller_Robot_Motion::handleMessage_(uint16_t msg_type, const std::vector<uint8_t>& data)
{
    try {
        switch (msg_type) {
        case kReportPositionId: {
            size_t _off = 0;
            float x = read_be<float>(data, _off);
            float y = read_be<float>(data, _off);
            receiver_.onReportPosition(x, y);
            break;
        }
        case kReportStatusId: {
            size_t _off = 0;
            uint8_t code = read_be<uint8_t>(data, _off);
            receiver_.onReportStatus(code);
            break;
        }
        case kReportTelemetryId: {
            size_t _off = 0;
            RobotTelemetry telemetry = read_RobotTelemetry(data, _off);
            receiver_.onReportTelemetry(telemetry);
            break;
        }
        case kReportSensorIdsId: {
            size_t _off = 0;
            std::array<uint8_t, 4> sensor_ids{};
            for (auto& _e : sensor_ids) _e = read_be<uint8_t>(data, _off);
            receiver_.onReportSensorIds(sensor_ids);
            break;
        }
        default:
            break;
        }
    } catch (const DecodeError&) {
        // Truncated or malformed payload: drop the message.
    }
}