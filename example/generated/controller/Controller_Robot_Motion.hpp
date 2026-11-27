#pragma once

#include "IController_Robot_MotionSender.hpp"
#include "IController_Robot_MotionReceiver.hpp"
#include "Contract.hpp"
#include <yazit/IChannel.hpp>
#include <array>
#include <atomic>
#include <cstdint>
#include <cstring>
#include <functional>
#include <memory>
#include <string>
#include <vector>

class Controller_Robot_Motion : public IController_Robot_MotionSender {
public:
    Controller_Robot_Motion(std::shared_ptr<yazit::IChannel> channel,
                     IController_Robot_MotionReceiver& receiver);

    // Outgoing messages — call these to send data to the remote side
    void sendSetVelocity(float vx, float vy) override;
    void sendSetDriveMode(const DriveMode& mode) override;
    void sendStop() override;
    void sendSetWaypoints(const std::vector<float>& waypoints) override;

    // --- Interface contract check (see Contract.hpp) ---

    // Contract of the interface this code was generated from.
    static const ContractInfo kContract;

    using ContractHandler = std::function<void(ContractStatus status, const ContractInfo& peer)>;

    // Strict (default): data messages are neither sent nor delivered until the peer's
    // contract matches. Permissive: only report a mismatch. Set before channel->open().
    void setContractPolicy(ContractPolicy policy);

    // Called from the receive thread when the check result changes. Without a handler
    // a mismatch is written to std::cerr. Set before channel->open().
    void setContractHandler(ContractHandler handler);

    // Call every time the channel connects: resets the status and sends our contract.
    // The peer answers with its own, so it is enough for one side to call it.
    void announceContract();

    ContractStatus contractStatus() const { return contractStatus_.load(); }

private:
    void handleRawMessage_(uint16_t msg_type, const std::vector<uint8_t>& data);
    void handleContractHello_(const std::vector<uint8_t>& data);
    bool canExchange_() const;

    std::shared_ptr<yazit::IChannel> channel_;
    IController_Robot_MotionReceiver& receiver_;

    ContractPolicy contractPolicy_ = ContractPolicy::Strict;
    ContractHandler contractHandler_;
    std::atomic<ContractStatus> contractStatus_{ContractStatus::Unknown};

    // Message type identifiers used in the framing header
    static constexpr uint16_t kSetVelocityId = 1;
    static constexpr uint16_t kSetDriveModeId = 2;
    static constexpr uint16_t kStopId = 3;
    static constexpr uint16_t kSetWaypointsId = 4;
    static constexpr uint16_t kReportPositionId = 5;
    static constexpr uint16_t kReportStatusId = 6;
    static constexpr uint16_t kReportTelemetryId = 7;
    static constexpr uint16_t kReportSensorIdsId = 8;
};