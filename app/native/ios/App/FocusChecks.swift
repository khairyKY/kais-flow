import ActivityKit
import AlarmKit
import SwiftUI
import UIKit

/// Settings → "iPhone checks": a 1-minute round and the loud ring, with what iOS did about them.
@MainActor
final class FocusChecks: ObservableObject {
    static let shared = FocusChecks()

    @Published private(set) var log = UserDefaults.standard.stringArray(forKey: "kf-island-log") ?? []
    private let defaults = UserDefaults.standard
    private var alarms: Task<Void, Never>?
    private let time: DateFormatter = {
        let format = DateFormatter()
        format.locale = Locale(identifier: "en_US_POSIX")
        format.dateFormat = "HH:mm:ss"
        return format
    }()

    private init() {}

    func launch(kept: Round?) {
        note("iOS started the app (\(appState)), kept round: \(kept?.phase.rawValue ?? "none")")
        if #available(iOS 26, *), defaults.bool(forKey: "kf-ring-used") { watchAlarms() }
    }

    func note(_ line: String) {
        log = Array((["\(time.string(from: Date()))  \(line)"] + log).prefix(200))
        defaults.set(log, forKey: "kf-island-log")
    }

    func press(_ action: String, source: String, result: String) {
        note("\(action) from \(source), app \(appState): \(result)")
    }

    func island(_ id: String, state: ActivityState) {
        let last = "\(id):\(state)"
        guard last != defaults.string(forKey: "kf-island-state") else { return }
        defaults.set(last, forKey: "kf-island-state")
        note("island is \(state)")
    }

    func ring() async {
        guard #available(iOS 26, *) else {
            note("Loud ring needs iOS 26 or later")
            return
        }
        do {
            let manager = AlarmManager.shared
            let authorization = try await manager.requestAuthorization()
            note("Alarm permission: \(authorization)")
            guard authorization == .authorized else { return }
            defaults.set(true, forKey: "kf-ring-used")
            watchAlarms()
            let alert = AlarmPresentation.Alert(title: "Loud ring test",
                                                stopButton: AlarmButton(text: "Stop", textColor: .white, systemImageName: "stop.fill"),
                                                secondaryButton: nil, secondaryButtonBehavior: nil)
            let attributes = AlarmAttributes(presentation: AlarmPresentation(alert: alert), metadata: RingTestMetadata(),
                                             tintColor: Color(uiColor: .systemOrange))
            let configuration = AlarmManager.AlarmConfiguration(schedule: .fixed(Date().addingTimeInterval(15)),
                                                                attributes: attributes, sound: .named("kf-ring.wav"))
            _ = try await manager.schedule(id: UUID(), configuration: configuration)
            note("Loud ring set for 15 seconds from now")
        } catch {
            note("Alarm error: \(String(reflecting: error))")
        }
    }

    @available(iOS 26, *)
    private func watchAlarms() {
        guard alarms == nil else { return }
        alarms = Task {
            for await list in AlarmManager.shared.alarmUpdates {
                note("iOS alarms: " + (list.isEmpty ? "none" : list.map { "\($0.id.uuidString.prefix(4)) \($0.state)" }.joined(separator: ", ")))
            }
        }
    }

    private var appState: String {
        switch UIApplication.shared.applicationState {
        case .active: return "active"
        case .inactive: return "inactive"
        case .background: return "background"
        @unknown default: return "unknown"
        }
    }
}

@available(iOS 26, *)
private struct RingTestMetadata: AlarmMetadata {}

struct FocusChecksPage: View {
    @ObservedObject var checks: FocusChecks
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Button("Start a 1-minute round") { Task { await RoundKeeper.shared.startTest() } }
                    Button("Loud ring in 15 seconds") { Task { await checks.ring() } }
                    Button("End the check") { Task { await RoundKeeper.shared.endTest() } }
                    Button("Copy results") { UIPasteboard.general.string = checks.log.joined(separator: "\n") }
                } footer: {
                    Text("Start, then leave the app or lock your phone. This round is not saved to your day.")
                }
                Section("Results") {
                    Text(checks.log.joined(separator: "\n")).font(.footnote.monospaced())
                }
            }
            .navigationTitle("iPhone checks")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Close") { dismiss() } } }
        }
    }
}
