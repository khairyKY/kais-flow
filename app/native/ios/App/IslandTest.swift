import ActivityKit
import AlarmKit
import SwiftUI
import UIKit
import UserNotifications

@MainActor
final class IslandTest: ObservableObject {
    static let shared = IslandTest()
    static let enabled = Bundle.main.object(forInfoDictionaryKey: "KfIslandTest") as? Bool == true

    @Published private(set) var log = UserDefaults.standard.stringArray(forKey: "kf-island-log") ?? []
    private let notifications = UNUserNotificationCenter.current()
    private let delegate = IslandNotificationDelegate()
    private let defaults = UserDefaults.standard
    private let noticeID = "kf-island"
    private var pendingChange: Task<Void, Never>?
    private var tracked: Activity<RoundAttributes>?
    private let time: DateFormatter = {
        let format = DateFormatter()
        format.dateFormat = "HH:mm:ss"
        return format
    }()

    private init() {}

    func launch() {
        guard Self.enabled else { return }
        RoundIntent.run = { order, seq, source in
            await IslandTest.shared.handle(order, seq: seq, source: source)
        }
        install()
        note("iOS started the app (\(appState))")
        NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { _ in
            Task { @MainActor in await IslandTest.shared.refresh() }
        }
        NotificationCenter.default.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { _ in
            Task { @MainActor in await IslandTest.shared.mergeCategories() }
        }
    }

    func install() {
        guard Self.enabled, notifications.delegate !== delegate else { return }
        delegate.previous = notifications.delegate
        notifications.delegate = delegate
    }

    func start() async {
        await change {
            do {
                let granted = try await self.notifications.requestAuthorization(options: [.alert, .sound])
                self.note("Notification permission \(granted ? "granted" : "denied")")
            } catch {
                self.note("Notification permission error: \(String(reflecting: error))")
            }
            let existing = self.running
            let lastSeq = max(self.defaults.integer(forKey: "kf-island-seq"), existing.map { $0.content.state.seq }.max() ?? 0)
            for activity in existing {
                let old = activity.content.state
                await activity.end(nil, dismissalPolicy: .immediate)
                self.noteExpiry(from: old, to: old.settled(at: Date()))
            }
            await self.planNotification(for: nil)
            self.notifications.removeDeliveredNotifications(withIdentifiers: [self.noticeID])

            let round = Round.start(title: "Island test", next: "Second test task", of: 2,
                                    focusMin: 3, breakMin: 3, moreMin: 2, at: Date(), seq: lastSeq + 1)
            let details = "areActivitiesEnabled=\(ActivityAuthorizationInfo().areActivitiesEnabled), shared folder \(Store.folder == nil ? "missing" : "available")"
            do {
                let activity = try Activity<RoundAttributes>.request(attributes: RoundAttributes(), content: self.content(round), pushType: nil)
                self.tracked = activity
                self.defaults.set(round.seq, forKey: "kf-island-seq")
                self.note("Island started (\(details))")
                self.noteState(of: activity)
                await self.planNotification(for: round)
            } catch {
                self.note("Island start failed: \(String(reflecting: error)) (\(details))")
            }
        }
    }

    func handle(_ order: Order, seq: Int?, source: String) async {
        await change {
            let action = "\(order.rawValue) from \(source), app \(self.appState)"
            guard let activity = self.running.first else {
                self.note("\(action), ignored (no island)")
                return
            }
            self.tracked = activity
            self.noteState(of: activity)
            let now = Date()
            let old = activity.content.state
            let seq = seq ?? old.seq
            let settled = old.settled(at: now)
            let new = old.apply(order, seq: seq, at: now)
            if let new {
                if new != old {
                    await activity.update(self.content(new))
                    self.defaults.set(new.seq, forKey: "kf-island-seq")
                    await self.planNotification(for: new)
                    self.noteExpiry(from: old, to: settled)
                }
                if new.seq == old.seq {
                    self.note("\(action), ignored (\(seq == old.seq ? settled.phase.rawValue : "old sequence"))")
                } else {
                    self.note("\(action), \(old.phase.rawValue) → \(new.phase.rawValue)")
                }
            } else {
                await activity.end(nil, dismissalPolicy: .immediate)
                await self.planNotification(for: nil)
                self.notifications.removeDeliveredNotifications(withIdentifiers: [self.noticeID])
                self.noteExpiry(from: old, to: settled)
                self.note("\(action), \(old.phase.rawValue) → ended")
                self.noteState(of: activity)
            }
        }
    }

    func end() async {
        await handle(.finish, seq: nil, source: "test page")
    }

    func refresh() async {
        await change {
            if let running = self.running.first { self.tracked = running }
            guard let activity = self.tracked else { return }
            self.noteState(of: activity)
            guard activity.activityState == .active || activity.activityState == .stale else { return }
            let old = activity.content.state
            let settled = old.settled(at: Date())
            guard settled != old else { return }
            await activity.update(self.content(settled))
            await self.planNotification(for: settled)
            self.noteExpiry(from: old, to: settled)
        }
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
            let alert = AlarmPresentation.Alert(title: "Loud ring test",
                                                stopButton: AlarmButton(text: "Stop", textColor: .white, systemImageName: "stop.fill"),
                                                secondaryButton: nil, secondaryButtonBehavior: nil)
            let attributes = AlarmAttributes(presentation: AlarmPresentation(alert: alert), metadata: RingTestMetadata(),
                                             tintColor: Color(uiColor: .systemOrange))
            let configuration = AlarmManager.AlarmConfiguration(schedule: .fixed(Date().addingTimeInterval(15)),
                                                                attributes: attributes)
            _ = try await manager.schedule(id: UUID(), configuration: configuration)
            note("Loud ring set for 15 seconds from now")
        } catch {
            note("Alarm error: \(String(reflecting: error))")
        }
    }

    fileprivate func note(_ line: String) {
        log = Array((["\(time.string(from: Date()))  \(line)"] + log).prefix(200))
        defaults.set(log, forKey: "kf-island-log")
    }

    private var running: [Activity<RoundAttributes>] {
        Activity<RoundAttributes>.activities.filter { $0.activityState == .active || $0.activityState == .stale }
    }

    private var appState: String {
        switch UIApplication.shared.applicationState {
        case .active: return "active"
        case .inactive: return "inactive"
        case .background: return "background"
        @unknown default: return "unknown"
        }
    }

    private func noteState(of activity: Activity<RoundAttributes>) {
        let state = String(describing: activity.activityState)
        let last = "\(activity.id):\(state)"
        guard last != defaults.string(forKey: "kf-island-state") else { return }
        defaults.set(last, forKey: "kf-island-state")
        note("island is \(state)")
    }

    private func noteExpiry(from old: Round, to settled: Round) {
        guard old.phase != settled.phase else { return }
        note(old.phase == .rest ? "Break over" : "Round \(old.n) ran out")
    }

    private func content(_ round: Round) -> ActivityContent<Round> {
        ActivityContent(state: round, staleDate: round.endsAt)
    }

    // Updating ActivityKit and scheduling the notification both suspend. Keep the sequence check and writes together.
    private func change(_ work: @escaping @MainActor () async -> Void) async {
        let previous = pendingChange
        let task = Task {
            await previous?.value
            await work()
        }
        pendingChange = task
        await task.value
    }

    private func planNotification(for round: Round?) async {
        await mergeCategories()
        notifications.removePendingNotificationRequests(withIdentifiers: [noticeID])
        guard let round, let endsAt = round.endsAt else { return }
        let content = UNMutableNotificationContent()
        let rest = round.phase == .rest
        content.title = rest ? "Break over" : "Round done"
        content.body = round.title
        content.sound = .default
        content.categoryIdentifier = rest ? "KF_ISLAND_REST" : "KF_ISLAND_OVER"
        content.userInfo = ["seq": round.seq]
        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: max(1, endsAt.timeIntervalSinceNow), repeats: false)
        do {
            try await notifications.add(UNNotificationRequest(identifier: noticeID, content: content, trigger: trigger))
        } catch {
            note("Notification scheduling error: \(String(reflecting: error))")
        }
    }

    private func mergeCategories() async {
        let over = UNNotificationCategory(identifier: "KF_ISLAND_OVER", actions: [
            UNNotificationAction(identifier: Order.startBreak.rawValue, title: "Start break", options: []),
            UNNotificationAction(identifier: Order.more.rawValue, title: "2 more min", options: [])
        ], intentIdentifiers: [], options: [])
        let rest = UNNotificationCategory(identifier: "KF_ISLAND_REST", actions: [
            UNNotificationAction(identifier: Order.startRound.rawValue, title: "Start round", options: [])
        ], intentIdentifiers: [], options: [])
        let existing = await notifications.notificationCategories()
        notifications.setNotificationCategories(Set(existing.filter { $0.identifier != over.identifier && $0.identifier != rest.identifier }).union([over, rest]))
    }
}

@available(iOS 26, *)
private struct RingTestMetadata: AlarmMetadata {}

private final class IslandNotificationDelegate: NSObject, UNUserNotificationCenterDelegate {
    weak var previous: UNUserNotificationCenterDelegate?

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping @Sendable (UNNotificationPresentationOptions) -> Void) {
        let content = notification.request.content
        guard content.categoryIdentifier.hasPrefix("KF_ISLAND") else {
            if previous?.userNotificationCenter?(center, willPresent: notification, withCompletionHandler: completionHandler) == nil {
                completionHandler([])
            }
            return
        }
        Task { @MainActor in
            IslandTest.shared.note("Notification shown: \(content.title)")
            await IslandTest.shared.refresh()
            completionHandler([.banner, .sound])
        }
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                withCompletionHandler completionHandler: @escaping @Sendable () -> Void) {
        let content = response.notification.request.content
        guard content.categoryIdentifier.hasPrefix("KF_ISLAND") else {
            if previous?.userNotificationCenter?(center, didReceive: response, withCompletionHandler: completionHandler) == nil {
                completionHandler()
            }
            return
        }
        Task { @MainActor in
            IslandTest.shared.note("Notification response: \(response.actionIdentifier)")
            if let order = Order(rawValue: response.actionIdentifier), let seq = content.userInfo["seq"] as? Int {
                await IslandTest.shared.handle(order, seq: seq, source: "notification")
            } else {
                await IslandTest.shared.refresh()
            }
            completionHandler()
        }
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, openSettingsFor notification: UNNotification?) {
        guard notification?.request.content.categoryIdentifier.hasPrefix("KF_ISLAND") != true else { return }
        previous?.userNotificationCenter?(center, openSettingsFor: notification)
    }
}

struct IslandTestPage: View {
    @ObservedObject var test: IslandTest
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Text("1. Start the test and allow notifications.")
                    Text("2. Go Home. Hold the island to try Pause and Resume.")
                    Text("3. Lock your phone. When the round ends, try its notification.")
                }
                Section {
                    Button("Start island test") { Task { await test.start() } }
                        .accessibilityIdentifier("kf-island-start")
                    Button("Loud ring in 15 seconds") { Task { await test.ring() } }
                    Button("End test") { Task { await test.end() } }
                    Button("Copy results") { UIPasteboard.general.string = test.log.joined(separator: "\n") }
                }
                Section("Results") {
                    Text(test.log.joined(separator: "\n")).font(.footnote.monospaced())
                        .accessibilityIdentifier("kf-island-log")
                }
            }
            .navigationTitle("Island test")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Close") { dismiss() } } }
            .task { await test.refresh() }
        }
    }
}
