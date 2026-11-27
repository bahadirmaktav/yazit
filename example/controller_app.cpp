#include <yazit/TcpServerChannel.hpp>

#include <atomic>
#include <chrono>
#include <condition_variable>
#include <iostream>
#include <mutex>
#include <string>

#include "generated/controller/Controller_Robot_Motion.hpp"

class ControllerReceiver : public IController_Robot_MotionReceiver {
public:
    Controller_Robot_Motion* svc = nullptr;

    std::mutex mtx;
    std::condition_variable cv;
    std::atomic<bool> connected_flow_started{false};
    std::atomic<bool> done{false};

    void onReportSensorIds(const std::array<uint8_t, 4>& sensor_ids) override {
        std::cout << "[Controller] onReportSensorIds(["
                  << static_cast<int>(sensor_ids[0]) << ", "
                  << static_cast<int>(sensor_ids[1]) << ", "
                  << static_cast<int>(sensor_ids[2]) << ", "
                  << static_cast<int>(sensor_ids[3]) << "])\n";
        connected_flow_started = true;
        if (svc) {
            svc->sendSetVelocity(1.0f, 0.0f);
        }
        cv.notify_all();
    }

    void onReportPosition(float x, float y) override {
        std::cout << "[Controller] onReportPosition(" << x << ", " << y << ")\n";
        if (svc) {
            svc->sendSetDriveMode(DriveMode::FORWARD);
        }
        cv.notify_all();
    }

    void onReportTelemetry(const RobotTelemetry&) override {
        std::cout << "[Controller] onReportTelemetry(...)\n";
        if (svc) {
            svc->sendStop();
        }
        cv.notify_all();
    }

    void onReportStatus(uint8_t code) override {
        std::cout << "[Controller] onReportStatus(" << static_cast<int>(code) << ")\n";
        done = true;
        cv.notify_all();
    }
};

int main(int argc, char** argv) {
    const bool permissive = argc > 1 && std::string(argv[1]) == "--permissive";

    auto channel = std::make_shared<yazit::TcpServerChannel>(9100);
    channel->setReconnectInterval(std::chrono::seconds(1));

    ControllerReceiver receiver;
    Controller_Robot_Motion svc(channel, receiver);
    receiver.svc = &svc;

    // Interface contract check: announce ours on every connect, report the peer's.
    if (permissive)
        svc.setContractPolicy(ContractPolicy::Permissive);
    svc.setContractHandler([](ContractStatus status, const ContractInfo& peer) {
        std::cout << "[Controller] contract "
                  << (status == ContractStatus::Matched ? "matched: " : "MISMATCH: ")
                  << "local " << describe_contract(Controller_Robot_Motion::kContract)
                  << ", peer " << describe_contract(peer) << std::endl;
    });
    channel->setStateHandler([&svc](yazit::ChannelState state) {
        if (state == yazit::ChannelState::Connected)
            svc.announceContract();
    });

    channel->open();
    std::cout << "[Controller] Waiting for first incoming message...\n";

    std::unique_lock<std::mutex> lock(receiver.mtx);
    receiver.cv.wait_for(lock, std::chrono::seconds(120), [&] { return receiver.done.load(); });

    channel->close();
    std::cout << "[Controller] Done.\n";
    return receiver.done ? 0 : 1;
}
