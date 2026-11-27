#include "Controller_Robot_Motion.hpp"
#include "Serializer.hpp"

#include <stdexcept>
#include <utility>

namespace {
// Compile time of this file, sent in the handshake to tell builds apart.
const char* const kBuildTime = __DATE__ " " __TIME__;
}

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
    channel_->setStateHandler(
        [this](yazit::ChannelState s) {
            onChannelState_(s);
        });
}

void Controller_Robot_Motion::setStateHandler(StateHandler handler)
{
    std::lock_guard<std::mutex> lk(mu_);
    stateHandler_ = std::move(handler);
}

void Controller_Robot_Motion::setHandshakeHandler(HandshakeHandler handler)
{
    std::lock_guard<std::mutex> lk(mu_);
    handshakeHandler_ = std::move(handler);
}

void Controller_Robot_Motion::setLogHandler(HandshakeLogHandler handler)
{
    std::lock_guard<std::mutex> lk(mu_);
    logHandler_ = std::move(handler);
}

HandshakeInfo Controller_Robot_Motion::localHandshake() const
{
    HandshakeInfo h;
    h.component         = kLocalComponent;
    h.interface_name    = kInterfaceName;
    h.service           = kServiceName;
    h.interface_version = kInterfaceVersion;
    h.version_date      = kInterfaceVersionDate;
    h.contract_hash     = kContractHash;
    h.build_time        = kBuildTime;
    return h;
}

HandshakeInfo Controller_Robot_Motion::peerHandshake() const
{
    std::lock_guard<std::mutex> lk(mu_);
    return peer_;
}

// --- Contract handshake ---

void Controller_Robot_Motion::onChannelState_(yazit::ChannelState state)
{
    if (state == yazit::ChannelState::Connected) {
        handshake_ = HandshakeState::Pending;
        if (!channel_->send(kHandshakeMsgId, encode_handshake(localHandshake())))
            log_(std::string(kInterfaceName) + "/" + kServiceName + ": could not send the contract handshake");
    } else {
        handshake_ = HandshakeState::Pending;
    }

    StateHandler h;
    { std::lock_guard<std::mutex> lk(mu_); h = stateHandler_; }
    if (h) h(state);
}

void Controller_Robot_Motion::onHandshake_(const std::vector<uint8_t>& data)
{
    const HandshakeInfo local = localHandshake();
    HandshakeInfo peer;
    std::string problem;
    try {
        peer = decode_handshake(data);
        if (peer.protocol != kHandshakeProtocol)
            problem = "unsupported handshake protocol " + std::to_string(peer.protocol);
        else if (peer.service != local.service)
            problem = "peer service is " + peer.service;
        else if (peer.contract_hash != local.contract_hash)
            problem = peer.interface_version != 0 && local.interface_version != 0
                      && peer.interface_version != local.interface_version
                ? (peer.interface_version < local.interface_version
                       ? "peer runs an older contract" : "peer runs a newer contract")
                : "contract hash differs";
    } catch (const DecodeError&) {
        problem = "malformed handshake";
    }

    const std::string label = std::string(kInterfaceName) + "/" + kServiceName;
    std::string line;
    if (problem.empty()) {
        line = label + ": contract verified with " + describe_handshake(peer);
    } else {
        line = label + " contract mismatch: local " + describe_handshake(local)
             + ", peer " + describe_handshake(peer) + " - " + problem
             + "; data exchange blocked";
    }

    HandshakeHandler h;
    {
        std::lock_guard<std::mutex> lk(mu_);
        peer_ = peer;
        mismatch_ = problem.empty() ? std::string() : line;
        h = handshakeHandler_;
    }
    const HandshakeState state = problem.empty() ? HandshakeState::Verified : HandshakeState::Mismatch;
    handshake_ = state;
    log_(line);
    if (h) h(state, peer);
}

bool Controller_Robot_Motion::ready_(const std::string& action)
{
    switch (handshake_.load()) {
    case HandshakeState::Verified:
        return true;
    case HandshakeState::Pending:
        log_(std::string(kInterfaceName) + "/" + kServiceName + ": " + action
             + " refused - contract handshake with the peer has not completed");
        return false;
    case HandshakeState::Mismatch:
    default: {
        std::string reason;
        { std::lock_guard<std::mutex> lk(mu_); reason = mismatch_; }
        log_(action + " refused - " + reason);
        return false;
    }
    }
}

void Controller_Robot_Motion::log_(const std::string& line)
{
    HandshakeLogHandler h;
    { std::lock_guard<std::mutex> lk(mu_); h = logHandler_; }
    if (h) h(line);
}

// --- Outgoing messages ---

bool Controller_Robot_Motion::sendSetVelocity(float vx, float vy)
{
    if (!ready_("sendSetVelocity"))
        return false;
    std::vector<uint8_t> payload;
    write_be(payload, vx);
    write_be(payload, vy);
    return channel_->send(kSetVelocityId, payload);
}

bool Controller_Robot_Motion::sendSetDriveMode(const DriveMode& mode)
{
    if (!ready_("sendSetDriveMode"))
        return false;
    std::vector<uint8_t> payload;
    write_be(payload, static_cast<uint8_t>(mode));
    return channel_->send(kSetDriveModeId, payload);
}

bool Controller_Robot_Motion::sendStop()
{
    if (!ready_("sendStop"))
        return false;
    std::vector<uint8_t> payload;
    return channel_->send(kStopId, payload);
}

bool Controller_Robot_Motion::sendSetWaypoints(const std::vector<float>& waypoints)
{
    if (!ready_("sendSetWaypoints"))
        return false;
    std::vector<uint8_t> payload;
    write_be(payload, static_cast<uint32_t>(waypoints.size()));
    for (const auto& _e : waypoints) write_be(payload, _e);
    return channel_->send(kSetWaypointsId, payload);
}

// --- Incoming message dispatch ---

void Controller_Robot_Motion::handleRawMessage_(uint16_t msg_type, const std::vector<uint8_t>& data)
{
    if (msg_type == kHandshakeMsgId) {
        onHandshake_(data);
        return;
    }
    if (!ready_("incoming message " + std::to_string(msg_type)))
        return;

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