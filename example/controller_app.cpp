#include <yazit/TcpServerChannel.hpp>

#include <atomic>
#include <chrono>
#include <condition_variable>
#include <iostream>
#include <mutex>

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

int main() {
    auto channel = std::make_shared<yazit::TcpServerChannel>(9100);
    channel->setReconnectInterval(std::chrono::seconds(1));

    ControllerReceiver receiver;
    Controller_Robot_Motion svc(channel, receiver);
    receiver.svc = &svc;

    // The service sends its interface handshake on connect and exchanges data only
    // after the peer's handshake matched (see the log line it prints).

    channel->open();
    std::cout << "[Controller] Waiting for first incoming message...\n";

    std::unique_lock<std::mutex> lock(receiver.mtx);
    receiver.cv.wait_for(lock, std::chrono::seconds(120), [&] { return receiver.done.load(); });

    channel->close();
    std::cout << "[Controller] Done.\n";
    return receiver.done ? 0 : 1;
}
