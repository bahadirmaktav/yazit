#include "Controller_Robot_Motion.hpp"
#include "Serializer.hpp"

#include <iostream>
#include <stdexcept>

// Interface Motion, unsaved changes (version 0)
const ContractInfo Controller_Robot_Motion::kContract = {
    "Motion",
    0u,
    {{
        0xb9, 0x27, 0x27, 0x20, 0x48, 0xd6, 0x73, 0x5c,
        0xfe, 0xb5, 0x5f, 0xa8, 0xc4, 0x76, 0x14, 0x8e,
        0x9b, 0x3a, 0x75, 0x4e, 0xec, 0x0b, 0x06, 0x5e,
        0x21, 0xe1, 0xac, 0x8a, 0xe5, 0x71, 0x48, 0xe9
    }},
};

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
}

// --- Outgoing messages ---

void Controller_Robot_Motion::sendSetVelocity(float vx, float vy)
{
    if (!canExchange_())
        return;  // Strict policy: peer contract not verified yet
    std::vector<uint8_t> payload;
    write_be(payload, vx);
    write_be(payload, vy);
    channel_->send(kSetVelocityId, payload);
}

void Controller_Robot_Motion::sendSetDriveMode(const DriveMode& mode)
{
    if (!canExchange_())
        return;  // Strict policy: peer contract not verified yet
    std::vector<uint8_t> payload;
    write_be(payload, static_cast<uint8_t>(mode));
    channel_->send(kSetDriveModeId, payload);
}

void Controller_Robot_Motion::sendStop()
{
    if (!canExchange_())
        return;  // Strict policy: peer contract not verified yet
    std::vector<uint8_t> payload;
    channel_->send(kStopId, payload);
}

void Controller_Robot_Motion::sendSetWaypoints(const std::vector<float>& waypoints)
{
    if (!canExchange_())
        return;  // Strict policy: peer contract not verified yet
    std::vector<uint8_t> payload;
    write_be(payload, static_cast<uint32_t>(waypoints.size()));
    for (const auto& _e : waypoints) write_be(payload, _e);
    channel_->send(kSetWaypointsId, payload);
}

// --- Interface contract check ---

void Controller_Robot_Motion::setContractPolicy(ContractPolicy policy)
{
    contractPolicy_ = policy;
}

void Controller_Robot_Motion::setContractHandler(ContractHandler handler)
{
    contractHandler_ = std::move(handler);
}

void Controller_Robot_Motion::announceContract()
{
    contractStatus_ = ContractStatus::Unknown;
    channel_->send(kContractHelloId, encode_contract_hello(kContract, false));
}

bool Controller_Robot_Motion::canExchange_() const
{
    return contractPolicy_ == ContractPolicy::Permissive
        || contractStatus_.load() == ContractStatus::Matched;
}

void Controller_Robot_Motion::handleContractHello_(const std::vector<uint8_t>& data)
{
    ContractInfo peer;
    bool reply = false;
    try {
        peer = decode_contract_hello(data, reply);
    } catch (const DecodeError&) {
        return;  // malformed hello: ignore
    }
    if (!reply)
        channel_->send(kContractHelloId, encode_contract_hello(kContract, true));

    const ContractStatus status = (peer.hash == kContract.hash)
        ? ContractStatus::Matched : ContractStatus::Mismatched;
    // Both sides announcing produces two hellos; report only when the result changes.
    if (contractStatus_.exchange(status) == status)
        return;

    if (contractHandler_) {
        contractHandler_(status, peer);
    } else if (status == ContractStatus::Mismatched) {
        std::cerr << "[Controller_Robot_Motion] contract mismatch: local " << describe_contract(kContract)
                  << ", peer " << describe_contract(peer)
                  << (contractPolicy_ == ContractPolicy::Strict ? " - messages blocked" : "") << "\n";
    }
}

// --- Incoming message dispatch ---

void Controller_Robot_Motion::handleRawMessage_(uint16_t msg_type, const std::vector<uint8_t>& data)
{
    if (msg_type == kContractHelloId) {
        handleContractHello_(data);
        return;
    }
    if (!canExchange_())
        return;  // Strict policy: peer contract not verified yet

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