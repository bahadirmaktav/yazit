#pragma once

#include "Serializer.hpp"

#include <yazit/IChannel.hpp>

#include <algorithm>
#include <atomic>
#include <cstdint>
#include <functional>
#include <iostream>
#include <iterator>
#include <map>
#include <memory>
#include <mutex>
#include <string>
#include <utility>
#include <vector>

// One ServiceLink per channel. Every generated service that talks over the
// channel attaches to it. The link owns the channel's message and state
// handlers, routes incoming frames to the right service and runs the contract
// handshake. Close the channel before destroying the link and its services.
//
// Contract handshake: when the channel connects, each attached service sends
// one frame (message id kHandshakeMsgId) with its contract. A service exchanges
// data only after the peer's frame for the same interface/service has arrived
// with an equal contract hash. Until then incoming data is dropped, send*()
// returns false and the reason goes to the log handler.
//
// Handshake payload (big-endian, Serializer.hpp encoding):
//   uint8  protocol        kHandshakeProtocol
//   string interface_name
//   string service
//   uint16 version         interface version, 0 = generated from unsaved changes
//   string contract_hash   sha256 (hex) of the interface contract

constexpr uint16_t kHandshakeMsgId    = 0xFF00;
constexpr uint8_t  kHandshakeProtocol = 2;

struct ServiceContract {
    const char* interface_name = "";
    const char* service        = "";
    uint16_t    version        = 0;
    const char* contract_hash  = "";
};

class ServiceLink {
public:
    using StateHandler   = yazit::IChannel::StateHandler;
    using LogHandler     = std::function<void(const std::string&)>;
    using MessageHandler = yazit::IChannel::MessageHandler;

    // Per-service registration, owned by the generated service.
    struct Endpoint {
        ServiceContract       contract;
        std::vector<uint16_t> incoming_ids;
        MessageHandler        on_message;
        std::atomic<bool>     verified{false};
        std::string           problem;  // mismatch reason (guarded by the link), empty while pending
    };

    explicit ServiceLink(std::shared_ptr<yazit::IChannel> channel)
        : channel_(std::move(channel))
    {
        channel_->setMessageHandler(
            [this](uint16_t t, const std::vector<uint8_t>& d) { onFrame_(t, d); });
        channel_->setStateHandler(
            [this](yazit::ChannelState s) { onState_(s); });
    }

    ~ServiceLink()
    {
        channel_->setMessageHandler(nullptr);
        channel_->setStateHandler(nullptr);
    }

    ServiceLink(const ServiceLink&) = delete;
    ServiceLink& operator=(const ServiceLink&) = delete;

    const std::shared_ptr<yazit::IChannel>& channel() const { return channel_; }

    // The link owns the channel's state handler: register your own callback here.
    void setStateHandler(StateHandler handler)
    {
        std::lock_guard<std::mutex> lk(mu_);
        stateHandler_ = std::move(handler);
    }

    // Receives handshake results and refused messages. Default: std::cerr.
    void setLogHandler(LogHandler handler)
    {
        std::lock_guard<std::mutex> lk(mu_);
        logHandler_ = std::move(handler);
    }

    // --- Used by the generated services ---

    void attach(Endpoint* ep)
    {
        bool have_peer = false;
        Peer peer;
        {
            std::lock_guard<std::mutex> lk(mu_);
            endpoints_.push_back(ep);
            for (uint16_t id : ep->incoming_ids)
                routes_[id] = ep;
            auto it = peers_.find(key_(ep->contract.interface_name, ep->contract.service));
            if (it != peers_.end()) { have_peer = true; peer = it->second; }
        }
        // Attached after the channel connected: introduce ourselves now
        if (channel_->state() == yazit::ChannelState::Connected)
            sendHandshake_(*ep);
        if (have_peer)
            verify_(*ep, peer);
    }

    void detach(Endpoint* ep)
    {
        std::lock_guard<std::mutex> lk(mu_);
        endpoints_.erase(std::remove(endpoints_.begin(), endpoints_.end(), ep), endpoints_.end());
        for (auto it = routes_.begin(); it != routes_.end();)
            it = it->second == ep ? routes_.erase(it) : std::next(it);
    }

    // True when the endpoint may exchange data; otherwise logs why `action` was refused.
    bool ready(Endpoint& ep, const std::string& action)
    {
        if (ep.verified.load())
            return true;
        std::string problem;
        { std::lock_guard<std::mutex> lk(mu_); problem = ep.problem; }
        log_(label_(ep) + ": " + action + " refused - "
             + (problem.empty() ? "contract handshake with the peer has not completed" : problem));
        return false;
    }

    bool send(uint16_t type, const std::vector<uint8_t>& payload) { return channel_->send(type, payload); }

private:
    struct Peer { uint16_t version = 0; std::string hash; };

    static std::string key_(const std::string& iface, const std::string& service) { return iface + "/" + service; }
    static std::string label_(const Endpoint& ep) { return key_(ep.contract.interface_name, ep.contract.service); }
    static std::string version_(uint16_t v) { return v == 0 ? std::string("draft") : "v" + std::to_string(v); }

    void onState_(yazit::ChannelState state)
    {
        std::vector<Endpoint*> eps;
        StateHandler h;
        {
            std::lock_guard<std::mutex> lk(mu_);
            peers_.clear();
            for (Endpoint* ep : endpoints_) { ep->verified = false; ep->problem.clear(); }
            eps = endpoints_;
            h = stateHandler_;
        }
        if (state == yazit::ChannelState::Connected)
            for (Endpoint* ep : eps)
                sendHandshake_(*ep);
        if (h) h(state);
    }

    void sendHandshake_(const Endpoint& ep)
    {
        std::vector<uint8_t> v;
        write_be(v, kHandshakeProtocol);
        write_string(v, ep.contract.interface_name);
        write_string(v, ep.contract.service);
        write_be(v, ep.contract.version);
        write_string(v, ep.contract.contract_hash);
        if (!channel_->send(kHandshakeMsgId, v))
            log_(label_(ep) + ": could not send the contract handshake");
    }

    void onFrame_(uint16_t type, const std::vector<uint8_t>& data)
    {
        if (type == kHandshakeMsgId) {
            onHandshake_(data);
            return;
        }
        Endpoint* ep = nullptr;
        {
            std::lock_guard<std::mutex> lk(mu_);
            auto it = routes_.find(type);
            if (it != routes_.end()) ep = it->second;
        }
        if (!ep) {
            log_("incoming message " + std::to_string(type) + " dropped - no attached service handles it");
            return;
        }
        if (ready(*ep, "incoming message " + std::to_string(type)))
            ep->on_message(type, data);
    }

    void onHandshake_(const std::vector<uint8_t>& data)
    {
        std::string iface, service;
        Peer peer;
        try {
            size_t off = 0;
            const uint8_t protocol = read_be<uint8_t>(data, off);
            if (protocol != kHandshakeProtocol) {
                log_("peer handshake protocol " + std::to_string(protocol) + " is not supported (expected "
                     + std::to_string(kHandshakeProtocol) + ") - regenerate the code on both sides");
                return;
            }
            iface        = read_string(data, off);
            service      = read_string(data, off);
            peer.version = read_be<uint16_t>(data, off);
            peer.hash    = read_string(data, off);
        } catch (const DecodeError&) {
            log_("malformed contract handshake dropped");
            return;
        }

        Endpoint* ep = nullptr;
        {
            std::lock_guard<std::mutex> lk(mu_);
            peers_[key_(iface, service)] = peer;
            for (Endpoint* e : endpoints_)
                if (iface == e->contract.interface_name && service == e->contract.service) { ep = e; break; }
        }
        if (ep)
            verify_(*ep, peer);
        else
            log_(key_(iface, service) + ": peer offers this service, no local service attached");
    }

    void verify_(Endpoint& ep, const Peer& peer)
    {
        const bool ok = peer.hash == ep.contract.contract_hash;
        std::string line;
        if (ok) {
            line = label_(ep) + ": contract verified with peer " + version_(peer.version);
        } else {
            const uint16_t local = ep.contract.version;
            line = label_(ep) + ": contract mismatch - local " + version_(local)
                 + " (" + std::string(ep.contract.contract_hash).substr(0, 8) + "), peer "
                 + version_(peer.version) + " (" + peer.hash.substr(0, 8) + ")";
            if (local != 0 && peer.version != 0 && local != peer.version)
                line += peer.version < local ? ", peer is older" : ", peer is newer";
            line += "; data exchange blocked";
        }
        {
            std::lock_guard<std::mutex> lk(mu_);
            ep.problem = ok ? std::string() : line;
        }
        ep.verified = ok;
        log_(line);
    }

    void log_(const std::string& line)
    {
        LogHandler h;
        { std::lock_guard<std::mutex> lk(mu_); h = logHandler_; }
        if (h) h(line);
    }

    std::shared_ptr<yazit::IChannel> channel_;
    std::mutex mu_;
    std::vector<Endpoint*> endpoints_;
    std::map<uint16_t, Endpoint*> routes_;
    std::map<std::string, Peer> peers_;  // peer handshakes received on this connection
    StateHandler stateHandler_;
    LogHandler logHandler_ = [](const std::string& line) { std::cerr << "[yazit] " << line << '\n'; };
};
