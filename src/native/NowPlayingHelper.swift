import Foundation
import AppKit
import MediaPlayer

// MARK: - Command output helper

func sendCommand(_ name: String, extra: [String: String] = [:]) {
    var dict: [String: Any] = ["type": "command", "name": name]
    for (k, v) in extra { dict[k] = v }
    guard let data = try? JSONSerialization.data(withJSONObject: dict),
          let str = String(data: data, encoding: .utf8) else { return }
    FileHandle.standardOutput.write((str + "\n").data(using: .utf8)!)
}

// MARK: - Menu action target

final class MenuActionTarget: NSObject {
    @objc func togglePlayPause() { sendCommand("togglePlayPause") }
    @objc func nextTrack()       { sendCommand("nextTrack") }
    @objc func advance()         { sendCommand("advance") }

    @objc func jumpToGroup(_ sender: NSMenuItem) {
        guard let id = sender.representedObject as? String else { return }
        sendCommand("jumpToGroup", extra: ["groupId": id])
    }

    @objc func jumpToPlaylist(_ sender: NSMenuItem) {
        guard let id = sender.representedObject as? String else { return }
        sendCommand("jumpToPlaylist", extra: ["playlistId": id])
    }

    @objc func runSegment(_ sender: NSMenuItem) {
        guard let id = sender.representedObject as? String else { return }
        sendCommand("runSegment", extra: ["segmentId": id])
    }

    @objc func quit() {
        sendCommand("quit")
        exit(0)
    }
}

// MARK: - JSON message types

struct UpdateTrackMessage: Decodable {
    let type: String
    let title: String
    let artist: String
    let album: String
    let duration: Double
    let artworkUrl: String?
}

struct UpdatePlaybackMessage: Decodable {
    let type: String
    let state: String           // "playing" | "paused"
}

struct MenuEntry: Decodable {
    let id: String
    let name: String
}

struct UpdateMenuMessage: Decodable {
    let type: String
    let nowPlayingLabel: String?
    let isPaused: Bool
    let groups: [MenuEntry]
    let playlists: [MenuEntry]
    let segments: [MenuEntry]
}

// MARK: - Menu bar controller

final class MenuBarController {
    private var statusItem: NSStatusItem?
    private let actionTarget = MenuActionTarget()

    func setup() {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        if let button = statusItem?.button {
            let image = NSImage(systemSymbolName: "music.note", accessibilityDescription: "AI Radio Station")
            image?.isTemplate = true
            button.image = image
        }
        buildMenu(nowPlayingLabel: nil, isPaused: false, groups: [], playlists: [], segments: [])
    }

    func update(_ msg: UpdateMenuMessage) {
        buildMenu(
            nowPlayingLabel: msg.nowPlayingLabel,
            isPaused: msg.isPaused,
            groups: msg.groups,
            playlists: msg.playlists,
            segments: msg.segments
        )
    }

    private func buildMenu(
        nowPlayingLabel: String?,
        isPaused: Bool,
        groups: [MenuEntry],
        playlists: [MenuEntry],
        segments: [MenuEntry]
    ) {
        let menu = NSMenu()
        let t = actionTarget

        if let label = nowPlayingLabel {
            let labelItem = NSMenuItem(title: label, action: nil, keyEquivalent: "")
            labelItem.isEnabled = false
            menu.addItem(labelItem)
            menu.addItem(.separator())
        }

        menu.addItem(makeItem(isPaused ? "Resume" : "Pause", #selector(MenuActionTarget.togglePlayPause), t))
        menu.addItem(makeItem("Skip Song",     #selector(MenuActionTarget.nextTrack), t))
        menu.addItem(makeItem("DJ Transition", #selector(MenuActionTarget.advance),   t))

        if !groups.isEmpty {
            menu.addItem(.separator())
            let sub = NSMenu()
            for g in groups {
                let i = makeItem(g.name, #selector(MenuActionTarget.jumpToGroup(_:)), t)
                i.representedObject = g.id
                sub.addItem(i)
            }
            menu.addItem(makeSubmenuItem("Switch Group", sub))
        }

        if groups.isEmpty && !playlists.isEmpty {
            menu.addItem(.separator())
            let sub = NSMenu()
            for p in playlists {
                let i = makeItem(p.name, #selector(MenuActionTarget.jumpToPlaylist(_:)), t)
                i.representedObject = p.id
                sub.addItem(i)
            }
            menu.addItem(makeSubmenuItem("Switch Playlist", sub))
        }

        if !segments.isEmpty {
            menu.addItem(.separator())
            let sub = NSMenu()
            for s in segments {
                let i = makeItem(s.name, #selector(MenuActionTarget.runSegment(_:)), t)
                i.representedObject = s.id
                sub.addItem(i)
            }
            menu.addItem(makeSubmenuItem("Run Segment", sub))
        }

        menu.addItem(.separator())
        let quitItem = makeItem("Quit", #selector(MenuActionTarget.quit), t)
        quitItem.keyEquivalent = "q"
        menu.addItem(quitItem)

        statusItem?.menu = menu
    }

    private func makeItem(_ title: String, _ action: Selector, _ target: AnyObject) -> NSMenuItem {
        let i = NSMenuItem(title: title, action: action, keyEquivalent: "")
        i.target = target
        return i
    }

    private func makeSubmenuItem(_ title: String, _ submenu: NSMenu) -> NSMenuItem {
        let i = NSMenuItem(title: title, action: nil, keyEquivalent: "")
        i.submenu = submenu
        return i
    }
}

// MARK: - Now Playing controller

final class NowPlayingController {
    private let center = MPNowPlayingInfoCenter.default()
    private let commandCenter = MPRemoteCommandCenter.shared()

    private var cachedArtworkUrl: String?
    private var cachedArtwork: MPMediaItemArtwork?

    func setup() {
        commandCenter.togglePlayPauseCommand.isEnabled = true
        commandCenter.togglePlayPauseCommand.addTarget { _ in
            sendCommand("togglePlayPause"); return .success
        }
        commandCenter.playCommand.isEnabled = true
        commandCenter.playCommand.addTarget { _ in
            sendCommand("togglePlayPause"); return .success
        }
        commandCenter.pauseCommand.isEnabled = true
        commandCenter.pauseCommand.addTarget { _ in
            sendCommand("togglePlayPause"); return .success
        }
        commandCenter.nextTrackCommand.isEnabled = true
        commandCenter.nextTrackCommand.addTarget { _ in
            sendCommand("nextTrack"); return .success
        }
        commandCenter.previousTrackCommand.isEnabled = true
        commandCenter.previousTrackCommand.addTarget { _ in
            sendCommand("previousTrack"); return .success
        }
        commandCenter.seekBackwardCommand.isEnabled = false
        commandCenter.seekForwardCommand.isEnabled = false
        commandCenter.skipBackwardCommand.isEnabled = false
        commandCenter.skipForwardCommand.isEnabled = false
        commandCenter.changePlaybackPositionCommand.isEnabled = false
    }

    func updateTrack(_ msg: UpdateTrackMessage) {
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: msg.title,
            MPMediaItemPropertyArtist: msg.artist,
            MPMediaItemPropertyAlbumTitle: msg.album,
            MPMediaItemPropertyPlaybackDuration: msg.duration,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: 0.0,
            MPNowPlayingInfoPropertyPlaybackRate: 1.0,
            MPNowPlayingInfoPropertyMediaType: MPNowPlayingInfoMediaType.audio.rawValue,
        ]

        if let url = msg.artworkUrl, url == cachedArtworkUrl, let artwork = cachedArtwork {
            info[MPMediaItemPropertyArtwork] = artwork
            center.nowPlayingInfo = info
            center.playbackState = .playing
        } else if let urlStr = msg.artworkUrl, let url = URL(string: urlStr) {
            center.nowPlayingInfo = info
            center.playbackState = .playing
            downloadArtwork(url: url) { [weak self] artwork in
                guard let self else { return }
                self.cachedArtworkUrl = urlStr
                self.cachedArtwork = artwork
                var updated = self.center.nowPlayingInfo ?? info
                updated[MPMediaItemPropertyArtwork] = artwork
                self.center.nowPlayingInfo = updated
            }
        } else {
            center.nowPlayingInfo = info
            center.playbackState = .playing
        }
    }

    func updatePlayback(_ msg: UpdatePlaybackMessage) {
        if msg.state == "playing" {
            center.playbackState = .playing
            if var info = center.nowPlayingInfo {
                info[MPNowPlayingInfoPropertyPlaybackRate] = 1.0
                center.nowPlayingInfo = info
            }
        } else {
            center.playbackState = .paused
            if var info = center.nowPlayingInfo {
                info[MPNowPlayingInfoPropertyPlaybackRate] = 0.0
                center.nowPlayingInfo = info
            }
        }
    }

    func clear() {
        center.nowPlayingInfo = nil
        center.playbackState = .unknown
    }

    private func downloadArtwork(url: URL, completion: @escaping (MPMediaItemArtwork?) -> Void) {
        URLSession.shared.dataTask(with: url) { data, _, _ in
            guard let data, let image = NSImage(data: data) else {
                DispatchQueue.main.async { completion(nil) }
                return
            }
            let artwork = MPMediaItemArtwork(boundsSize: image.size) { _ in image }
            DispatchQueue.main.async { completion(artwork) }
        }.resume()
    }
}

// MARK: - stdin reader

func readStdin(menuBar: MenuBarController, nowPlaying: NowPlayingController) {
    let decoder = JSONDecoder()
    while let line = readLine(strippingNewline: true) {
        guard !line.isEmpty else { continue }
        guard let data = line.data(using: .utf8) else { continue }

        guard let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let type_ = obj["type"] as? String else { continue }

        switch type_ {
        case "updateTrack":
            if let msg = try? decoder.decode(UpdateTrackMessage.self, from: data) {
                DispatchQueue.main.async { nowPlaying.updateTrack(msg) }
            }
        case "updatePlayback":
            if let msg = try? decoder.decode(UpdatePlaybackMessage.self, from: data) {
                DispatchQueue.main.async { nowPlaying.updatePlayback(msg) }
            }
        case "updateMenu":
            if let msg = try? decoder.decode(UpdateMenuMessage.self, from: data) {
                DispatchQueue.main.async { menuBar.update(msg) }
            }
        case "exit":
            DispatchQueue.main.async {
                nowPlaying.clear()
                exit(0)
            }
        default:
            break
        }
    }
    DispatchQueue.main.async {
        nowPlaying.clear()
        exit(0)
    }
}

// MARK: - Entry point

let app = NSApplication.shared
app.setActivationPolicy(.accessory)

let menuBar = MenuBarController()
menuBar.setup()

let nowPlaying = NowPlayingController()
nowPlaying.setup()

Thread.detachNewThread { readStdin(menuBar: menuBar, nowPlaying: nowPlaying) }

app.run()
