#include "Controller_Robot_Motion.hpp"
#include "Serializer.hpp"

#include <iostream>
#include <stdexcept>
#include <string>

// ---------------------------------------------------------------------------

Controller_Robot_Motion::Controller_Robot_Motion(
    std::shared_ptr<yazit::IChannel> channel,
    IController_Robot_MotionReceiver& receiver)
    : channel_(std::move(channel))
    , receiver_(receiver)
{
    channel_->setMessageHandler(
        [this](uint16_t t, const std::vector<uint8_t>& d) {
            handleRawMessage_(t, d);
        });
    channel_->setConnectedHandler([this] {
        peerCompatible_ = false;
        sendHandshake_();
    });
}

// --- Outgoing messages ---

void Controller_Robot_Motion::sendSetVelocity(float vx, float vy)
{
    if (!peerCompatible_)
        return;  // interface handshake has not matched
    std::vector<uint8_t> payload;
    write_be(payload, vx);
    write_be(payload, vy);
    channel_->send(kSetVelocityId, payload);
}

void Controller_Robot_Motion::sendSetDriveMode(const DriveMode& mode)
{
    if (!peerCompatible_)
        return;  // interface handshake has not matched
    std::vector<uint8_t> payload;
    write_be(payload, static_cast<uint8_t>(mode));
    channel_->send(kSetDriveModeId, payload);
}

void Controller_Robot_Motion::sendStop()
{
    if (!peerCompatible_)
        return;  // interface handshake has not matched
    std::vector<uint8_t> payload;
    channel_->send(kStopId, payload);
}

void Controller_Robot_Motion::sendSetWaypoints(const std::vector<float>& waypoints)
{
    if (!peerCompatible_)
        return;  // interface handshake has not matched
    std::vector<uint8_t> payload;
    write_be(payload, static_cast<uint32_t>(waypoints.size()));
    for (const auto& _e : waypoints) write_be(payload, _e);
    channel_->send(kSetWaypointsId, payload);
}

// --- Interface handshake ---

void Controller_Robot_Motion::sendHandshake_()
{
    std::vector<uint8_t> payload;
    write_be(payload, kInterfaceId);
    write_be(payload, kLocalComponentId);
    write_be(payload, kInterfaceVersion);
    write_be(payload, kContractHash);
    channel_->send(kHandshakeId, payload);
}

void Controller_Robot_Motion::handleHandshake_(const std::vector<uint8_t>& data)
{
    uint32_t interface_id = 0;
    uint32_t sender_id = 0;
    uint32_t version = 0;
    uint64_t contract_hash = 0;
    try {
        size_t _off = 0;
        interface_id = read_be<uint32_t>(data, _off);
        sender_id = read_be<uint32_t>(data, _off);
        version = read_be<uint32_t>(data, _off);
        contract_hash = read_be<uint64_t>(data, _off);
    } catch (const DecodeError&) {
        peerCompatible_ = false;
        std::cerr << "[Controller_Robot_Motion] handshake failed: malformed message - messages blocked\n";
        return;
    }

    auto ver = [](uint32_t v) { return v ? "v" + std::to_string(v) : std::string("unsaved"); };
    std::string problem;
    if (interface_id != kInterfaceId) {
        problem = "wrong interface: expected " + std::string(kInterfaceName) + "(" + std::to_string(kInterfaceId)
                + "), got interface " + std::to_string(interface_id);
    } else if (sender_id != kRemoteComponentId) {
        problem = "wrong component: expected " + std::string(kRemoteComponentName) + "(" + std::to_string(kRemoteComponentId)
                + "), got component " + std::to_string(sender_id);
    } else if (version != kInterfaceVersion) {
        problem = "version mismatch: local " + ver(kInterfaceVersion) + ", peer " + ver(version);
    } else if (contract_hash != kContractHash) {
        problem = "same version (" + ver(version) + "), different contract - generated from unsaved changes?";
    }

    if (problem.empty()) {
        peerCompatible_ = true;
        std::cout << "[Controller_Robot_Motion] handshake ok: " << kInterfaceName << " " << ver(kInterfaceVersion) << "\n";
    } else {
        peerCompatible_ = false;
        std::cerr << "[Controller_Robot_Motion] handshake failed: " << problem << " - messages blocked\n";
    }
}

// --- Incoming message dispatch ---

void Controller_Robot_Motion::handleRawMessage_(uint16_t msg_type, const std::vector<uint8_t>& data)
{
    if (msg_type == kHandshakeId) {
        handleHandshake_(data);
        return;
    }
    if (!peerCompatible_)
        return;  // interface handshake has not matched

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