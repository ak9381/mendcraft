// MendcraftSpotify — the iPhone is the music player. Spotify on THIS iPhone
// plays (to whatever the iPhone outputs to: its Bluetooth speaker); the web
// layer (src/music/nativeSpotify.ts) drives it through Spotify's App Remote
// (SpotifyiOS 5.0.1). The laptop never plays audio: its speaker presses ride
// the relay to this phone (src/music/iphoneMusic.ts).
//
//   connect({clientId})   no token yet: opens Spotify (authorizeAndPlayURI),
//                         which comes back through mendcraft-relay://spotify-callback
//                         → MendcraftSpotifyPlugin.handleOpenURL(url) → connect.
//                         Token kept: App Remote connect (wakes Spotify if needed).
//   resume / pause / next / previous / play({uri})   playerAPI
//   state()               {available, connected, playing, track, artist, volume}
//   setVolume({percent})  the iPhone's SYSTEM output volume (an offscreen
//                         MPVolumeView slider): App Remote cannot set volume.
//   event "playerState"   {connected, playing, track, artist}
//
// Without the SpotifyiOS package in the build this compiles to a stub that
// answers available:false (the web layer then says so on the tile).
// Setup: ios-src/plugins/SPOTIFY-SETUP.md.

import Foundation
import UIKit
import MediaPlayer
import AVFoundation
import Capacitor
#if canImport(SpotifyiOS)
import SpotifyiOS
#endif

@objc(MendcraftSpotifyPlugin)
public class MendcraftSpotifyPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "MendcraftSpotifyPlugin"
    public let jsName = "MendcraftSpotify"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "connect", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "resume", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pause", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "next", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "previous", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "play", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "state", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setVolume", returnType: CAPPluginReturnPromise),
    ]

    static let redirectURL = URL(string: "mendcraft-relay://spotify-callback")!
    /** The live instance, for the scene / app delegate's open-URL hook. */
    static weak var shared: MendcraftSpotifyPlugin?
    /** A callback URL that arrived before the plugin loaded (cold launch). */
    static var pendingURL: URL?
    /** The last callback seen (scheme, host, parameter names), for diagnosis. */
    static var lastCallback = "none"

    /** Call from SceneDelegate scene(_:openURLContexts:) and/or AppDelegate
     *  application(_:open:options:). True when the URL was Spotify's callback. */
    @discardableResult
    public static func handleOpenURL(_ url: URL) -> Bool {
        // What came back (keys only, never the token), for the tile when it fails.
        var keys: [String] = []
        if let q = URLComponents(url: url, resolvingAgainstBaseURL: false) {
            keys += (q.queryItems ?? []).map { $0.name }
            if let f = q.fragment { keys += f.split(separator: "&").map { String($0.split(separator: "=").first ?? "") } }
        }
        lastCallback = "\(url.scheme ?? "")://\(url.host ?? "") [\(keys.joined(separator: ","))]"
        guard url.scheme == redirectURL.scheme, url.host == redirectURL.host else { return false }
        if let p = shared { DispatchQueue.main.async { p.didOpen(url) } } else { pendingURL = url }
        return true
    }

    private var volumeView: MPVolumeView?
    private var observers: [NSObjectProtocol] = []

    override public func load() {
        MendcraftSpotifyPlugin.shared = self
        observers.append(NotificationCenter.default.addObserver(
            forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main
        ) { [weak self] _ in self?.reconnectIfNeeded() })
        if let url = MendcraftSpotifyPlugin.pendingURL {
            MendcraftSpotifyPlugin.pendingURL = nil
            DispatchQueue.main.async { [weak self] in self?.didOpen(url) }
        }
    }

    deinit { observers.forEach { NotificationCenter.default.removeObserver($0) } }

    // MARK: volume (system output, works with or without the Spotify kit)

    private func systemVolume() -> Int {
        return Int((AVAudioSession.sharedInstance().outputVolume * 100).rounded())
    }

    @objc func setVolume(_ call: CAPPluginCall) {
        guard let pct = call.getInt("percent") ?? call.getDouble("percent").map({ Int($0.rounded()) }), (0...100).contains(pct) else {
            call.reject("percent must be 0-100"); return
        }
        DispatchQueue.main.async {
            if self.volumeView == nil {
                // Offscreen but in the window: the slider only moves the system
                // volume while its view is in a window.
                let v = MPVolumeView(frame: CGRect(x: -2000, y: -2000, width: 10, height: 10))
                v.alpha = 0.01
                v.isUserInteractionEnabled = false
                self.bridge?.viewController?.view.addSubview(v)
                self.volumeView = v
            }
            guard let slider = self.volumeView?.subviews.compactMap({ $0 as? UISlider }).first else {
                call.reject("system volume unavailable"); return
            }
            // The slider is wired a moment after it enters the window.
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) {
                slider.setValue(Float(pct) / 100, animated: false)
                slider.sendActions(for: .valueChanged)
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) {
                    call.resolve(["volume": self.systemVolume()])
                }
            }
        }
    }

#if canImport(SpotifyiOS)
    private static let tokenKey = "mendcraft.spotify.appRemoteToken"
    private var appRemote: SPTAppRemote?
    private var clientId = ""
    private var playing = false
    private var track = ""
    private var artist = ""
    private var connectCalls: [CAPPluginCall] = []
    /** A connect is in flight: a second one (callback + became-active) would fail it. */
    private var connecting = false
    private var lastError = ""
    private lazy var remoteDelegate = RemoteDelegate(owner: self)
    /** PKCE sign-in (Spotify retired the implicit token App Remote used to ask
     *  for: the Spotify app answered "TokenExchanger … kPermanentNetworkError"). */
    private var sessionManager: SPTSessionManager?
    private lazy var sessionDelegate = SessionDelegate(owner: self)

    private var token: String? {
        get { UserDefaults.standard.string(forKey: MendcraftSpotifyPlugin.tokenKey) }
        set { UserDefaults.standard.set(newValue, forKey: MendcraftSpotifyPlugin.tokenKey) }
    }

    private static let clientIdKey = "mendcraft.spotify.clientId"
    private func remote(_ given: String) -> SPTAppRemote? {
        // The client id is remembered, so a callback that arrives before any
        // press this run (or after a relaunch) can still be used.
        let id = given.isEmpty ? (UserDefaults.standard.string(forKey: MendcraftSpotifyPlugin.clientIdKey) ?? "") : given
        if !given.isEmpty { UserDefaults.standard.set(given, forKey: MendcraftSpotifyPlugin.clientIdKey) }
        if let r = appRemote, id.isEmpty || id == clientId { return r }
        guard !id.isEmpty else { return appRemote }
        clientId = id
        let config = SPTConfiguration(clientID: id, redirectURL: MendcraftSpotifyPlugin.redirectURL)
        let r = SPTAppRemote(configuration: config, logLevel: .info)
        r.delegate = remoteDelegate
        appRemote = r
        return r
    }

    private var connected: Bool { appRemote?.isConnected == true }

    private func snapshot() -> [String: Any] {
        return ["available": true, "connected": connected, "playing": connected && playing, "track": track, "artist": artist, "volume": systemVolume(), "lastError": lastError, "callback": MendcraftSpotifyPlugin.lastCallback, "hasToken": token != nil]
    }

    private func emit() { notifyListeners("playerState", data: snapshot()) }

    @objc func state(_ call: CAPPluginCall) {
        DispatchQueue.main.async { call.resolve(self.snapshot()) }
    }

    @objc func connect(_ call: CAPPluginCall) {
        let id = call.getString("clientId") ?? ""
        DispatchQueue.main.async {
            guard let r = self.remote(id) else { call.reject("no Spotify client id"); return }
            if r.isConnected { call.resolve(self.snapshot()); return }
            if let t = self.token {
                self.connectCalls.append(call)
                self.startConnect(r, t, why: "press")
            } else {
                NSLog("[MendcraftSpotify] no token: PKCE sign-in through Spotify")
                // Opens Spotify for the sign-in; it returns through the callback URL
                // with a code the SDK exchanges (PKCE). The play call resolves now.
                let config = SPTConfiguration(clientID: self.clientId, redirectURL: MendcraftSpotifyPlugin.redirectURL)
                config.playURI = "" // Spotify resumes what it had, so it is awake for App Remote
                let m = SPTSessionManager(configuration: config, delegate: self.sessionDelegate)
                self.sessionManager = m
                var s = self.snapshot()
                if !m.isSpotifyAppInstalled { s["error"] = "Spotify is not installed on this iPhone"; call.resolve(s); return }
                m.initiateSession(with: [.appRemoteControl], options: .default, campaign: nil)
                s["authorizing"] = true
                call.resolve(s)
            }
        }
    }

    fileprivate func didOpen(_ url: URL) {
        if let m = sessionManager, m.application(UIApplication.shared, open: url, options: [:]) {
            NSLog("[MendcraftSpotify] callback handed to the session manager")
            return
        }
        guard let r = appRemote ?? remote("") else {
            // No client id known yet: keep the token from the URL for the next press.
            let comps = URLComponents(url: url, resolvingAgainstBaseURL: false)
            let frag = comps?.fragment.map { URLComponents(string: "x:?" + $0)?.queryItems ?? [] } ?? []
            if let t = ((comps?.queryItems ?? []) + frag).first(where: { $0.name == "access_token" })?.value { token = t }
            return
        }
        let params = r.authorizationParameters(from: url)
        if let t = params?[SPTAppRemoteAccessTokenKey] {
            NSLog("[MendcraftSpotify] callback: token received")
            token = t
            startConnect(r, t, why: "callback")
        } else if let err = params?[SPTAppRemoteErrorDescriptionKey] {
            NSLog("[MendcraftSpotify] callback error: %@", err)
            lastError = err
            failConnects(err)
        } else {
            NSLog("[MendcraftSpotify] callback without token: %@", url.absoluteString.prefix(80).description)
        }
    }

    private func reconnectIfNeeded() {
        guard let r = appRemote, !r.isConnected, let t = token else { return }
        startConnect(r, t, why: "became active")
    }

    /** Exactly one connect at a time. */
    private func startConnect(_ r: SPTAppRemote, _ t: String, why: String) {
        if r.isConnected { resolveConnects(); return }
        if connecting { NSLog("[MendcraftSpotify] connect (%@) skipped: one is in flight", why); return }
        connecting = true
        NSLog("[MendcraftSpotify] connect (%@)", why)
        r.connectionParameters.accessToken = t
        r.connect()
    }

    fileprivate func didInitiate(_ session: SPTSession) {
        NSLog("[MendcraftSpotify] session ready")
        token = session.accessToken
        lastError = ""
        guard let r = appRemote ?? remote("") else { return }
        startConnect(r, session.accessToken, why: "session")
    }

    fileprivate func didFailSession(_ error: Error) {
        let e = error as NSError
        lastError = "sign-in failed: \(e.localizedDescription) [\(e.domain) \(e.code)]"
        NSLog("[MendcraftSpotify] %@", lastError)
        emit()
    }

    fileprivate func didConnect() {
        connecting = false
        lastError = ""
        NSLog("[MendcraftSpotify] connected")
        appRemote?.playerAPI?.delegate = remoteDelegate
        appRemote?.playerAPI?.subscribe(toPlayerState: { _, _ in })
        appRemote?.playerAPI?.getPlayerState { [weak self] result, _ in
            if let s = result as? SPTAppRemotePlayerState { self?.apply(s) }
            self?.resolveConnects()
        }
    }

    fileprivate func didFail(_ error: Error?, wasConnecting: Bool) {
        connecting = false
        let msg = (error as NSError?).map { "\($0.localizedDescription) [\($0.domain) \($0.code)] \(($0.userInfo[NSUnderlyingErrorKey] as? NSError)?.localizedDescription ?? "")" } ?? "Spotify did not connect"
        NSLog("[MendcraftSpotify] connect failed: %@", msg)
        lastError = msg
        emit()
        guard wasConnecting, !connectCalls.isEmpty else { return }
        // No automatic trip back to Spotify (that looped): the press reports
        // why, and the next press with no token authorizes again.
        failConnects(msg)
    }

    private func resolveConnects() {
        let calls = connectCalls; connectCalls = []
        calls.forEach { $0.resolve(snapshot()) }
        emit()
    }

    private func failConnects(_ message: String) {
        let calls = connectCalls; connectCalls = []
        calls.forEach { c in var s = snapshot(); s["error"] = message; c.resolve(s) }
    }

    fileprivate func apply(_ s: SPTAppRemotePlayerState) {
        playing = !s.isPaused
        track = s.track.name
        artist = s.track.artist.name
        emit()
    }

    /** Runs one player command; resolves with the state Spotify reports after it. */
    private func player(_ call: CAPPluginCall, _ run: @escaping (SPTAppRemotePlayerAPI, @escaping SPTAppRemoteCallback) -> Void) {
        DispatchQueue.main.async {
            guard self.connected, let api = self.appRemote?.playerAPI else { call.reject("not connected"); return }
            run(api) { _, error in
                if let error = error { call.reject(error.localizedDescription); return }
                api.getPlayerState { result, _ in
                    if let s = result as? SPTAppRemotePlayerState { self.apply(s) }
                    call.resolve(self.snapshot())
                }
            }
        }
    }

    @objc func resume(_ call: CAPPluginCall) { player(call) { api, cb in api.resume(cb) } }
    @objc func pause(_ call: CAPPluginCall) { player(call) { api, cb in api.pause(cb) } }
    @objc func next(_ call: CAPPluginCall) { player(call) { api, cb in api.skip(toNext: cb) } }
    @objc func previous(_ call: CAPPluginCall) { player(call) { api, cb in api.skip(toPrevious: cb) } }
    @objc func play(_ call: CAPPluginCall) {
        guard let uri = call.getString("uri"), uri.hasPrefix("spotify:"), uri.count <= 200 else {
            call.reject("uri must be a spotify: uri"); return
        }
        player(call) { api, cb in api.play(uri, callback: cb) }
    }

    /** NSObject delegate (the plugin's own superclass already is one, but the
     *  SPT protocols are kept off the plugin so the stub build stays simple). */
    fileprivate final class SessionDelegate: NSObject, SPTSessionManagerDelegate {
        weak var owner: MendcraftSpotifyPlugin?
        init(owner: MendcraftSpotifyPlugin) { self.owner = owner }
        func sessionManager(manager: SPTSessionManager, didInitiate session: SPTSession) {
            DispatchQueue.main.async { self.owner?.didInitiate(session) }
        }
        func sessionManager(manager: SPTSessionManager, didFailWith error: Error) {
            DispatchQueue.main.async { self.owner?.didFailSession(error) }
        }
        func sessionManager(manager: SPTSessionManager, didRenew session: SPTSession) {
            DispatchQueue.main.async { self.owner?.didInitiate(session) }
        }
    }

    fileprivate final class RemoteDelegate: NSObject, SPTAppRemoteDelegate, SPTAppRemotePlayerStateDelegate {
        weak var owner: MendcraftSpotifyPlugin?
        init(owner: MendcraftSpotifyPlugin) { self.owner = owner }
        func appRemoteDidEstablishConnection(_ appRemote: SPTAppRemote) {
            DispatchQueue.main.async { self.owner?.didConnect() }
        }
        func appRemote(_ appRemote: SPTAppRemote, didFailConnectionAttemptWithError error: Error?) {
            DispatchQueue.main.async { self.owner?.didFail(error, wasConnecting: true) }
        }
        func appRemote(_ appRemote: SPTAppRemote, didDisconnectWithError error: Error?) {
            DispatchQueue.main.async { self.owner?.didFail(error, wasConnecting: false) }
        }
        func playerStateDidChange(_ playerState: SPTAppRemotePlayerState) {
            DispatchQueue.main.async { self.owner?.apply(playerState) }
        }
    }
#else
    // Built without the SpotifyiOS package: every call says so.
    private func missing(_ call: CAPPluginCall) { call.resolve(["available": false, "connected": false, "playing": false, "track": "", "artist": "", "error": "SpotifyiOS is not in this build"]) }
    fileprivate func didOpen(_ url: URL) {}
    private func reconnectIfNeeded() {}
    @objc func state(_ call: CAPPluginCall) { missing(call) }
    @objc func connect(_ call: CAPPluginCall) { missing(call) }
    @objc func resume(_ call: CAPPluginCall) { call.reject("SpotifyiOS is not in this build") }
    @objc func pause(_ call: CAPPluginCall) { call.reject("SpotifyiOS is not in this build") }
    @objc func next(_ call: CAPPluginCall) { call.reject("SpotifyiOS is not in this build") }
    @objc func previous(_ call: CAPPluginCall) { call.reject("SpotifyiOS is not in this build") }
    @objc func play(_ call: CAPPluginCall) { call.reject("SpotifyiOS is not in this build") }
#endif
}
