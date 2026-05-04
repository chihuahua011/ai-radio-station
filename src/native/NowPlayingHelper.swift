import Foundation
import AppKit
import MediaPlayer

// MARK: - JSON message types

struct UpdateTrackMessage: Decodable {
    let type: String
    let title: String
    let artist: String
    let album: String
    let duration: Double        // seconds
    let artworkUrl: String?
}

struct UpdatePlaybackMessage: Decodable {
    let type: String
    let state: String           // "playing" | "paused"
}

// MARK: - Now Playing manager

final class NowPlayingController {
    private let center = MPNowPlayingInfoCenter.default()
    private let commandCenter = MPRemoteCommandCenter.shared()

    // Cached artwork so we don't re-download on every playback update
    private var cachedArtworkUrl: String?
    private var cachedArtwork: MPMediaItemArtwork?

    func setup() {
        // Register remote command handlers
        commandCenter.togglePlayPauseCommand.isEnabled = true
        commandCenter.togglePlayPauseCommand.addTarget { [weak self] _ in
            self?.writeCommand("togglePlayPause")
            return .success
        }

        commandCenter.playCommand.isEnabled = true
        commandCenter.playCommand.addTarget { [weak self] _ in
            self?.writeCommand("togglePlayPause")
            return .success
        }

        commandCenter.pauseCommand.isEnabled = true
        commandCenter.pauseCommand.addTarget { [weak self] _ in
            self?.writeCommand("togglePlayPause")
            return .success
        }

        commandCenter.nextTrackCommand.isEnabled = true
        commandCenter.nextTrackCommand.addTarget { [weak self] _ in
            self?.writeCommand("nextTrack")
            return .success
        }

        commandCenter.previousTrackCommand.isEnabled = true
        commandCenter.previousTrackCommand.addTarget { [weak self] _ in
            self?.writeCommand("previousTrack")
            return .success
        }

        // Disable commands that don't apply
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

        // Use cached artwork if URL hasn't changed
        if let url = msg.artworkUrl, url == cachedArtworkUrl, let artwork = cachedArtwork {
            info[MPMediaItemPropertyArtwork] = artwork
            center.nowPlayingInfo = info
            center.playbackState = .playing
        } else if let urlStr = msg.artworkUrl, let url = URL(string: urlStr) {
            // Download artwork asynchronously, then update info center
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

    // MARK: - Helpers

    private func writeCommand(_ name: String) {
        let line = "{\"type\":\"command\",\"name\":\"\(name)\"}\n"
        if let data = line.data(using: .utf8) {
            FileHandle.standardOutput.write(data)
        }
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

func readStdin(controller: NowPlayingController) {
    let decoder = JSONDecoder()
    while let line = readLine(strippingNewline: true) {
        guard !line.isEmpty else { continue }
        guard let data = line.data(using: .utf8) else { continue }

        // Peek at "type" field to dispatch
        guard let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let type_ = obj["type"] as? String else { continue }

        switch type_ {
        case "updateTrack":
            if let msg = try? decoder.decode(UpdateTrackMessage.self, from: data) {
                DispatchQueue.main.async { controller.updateTrack(msg) }
            }
        case "updatePlayback":
            if let msg = try? decoder.decode(UpdatePlaybackMessage.self, from: data) {
                DispatchQueue.main.async { controller.updatePlayback(msg) }
            }
        case "exit":
            DispatchQueue.main.async {
                controller.clear()
                exit(0)
            }
        default:
            break
        }
    }
    // stdin closed — clean up and exit
    DispatchQueue.main.async {
        controller.clear()
        exit(0)
    }
}

// MARK: - Entry point

let controller = NowPlayingController()
controller.setup()

// Read stdin on a background thread so the main RunLoop stays free for AppKit/MediaPlayer
Thread.detachNewThread { readStdin(controller: controller) }

RunLoop.main.run()
