import ActivityKit
import AppIntents
import UIKit
import UserNotifications
import WidgetKit

private struct FocusSettings: Codable, Equatable {
    var focusMin = 25, shortMin = 5, longMin = 20, longEvery = 4
    var queue: [RoundTask] = []
    var day = ""
    var names = false, island = true, notifyOver = true, notifyRest = true, quiet = false

    func start(at now: Date, seq: Int) -> Round {
        let format = DateFormatter()
        format.locale = Locale(identifier: "en_US_POSIX")
        format.timeZone = TimeZone(identifier: Store.snapshot()?.str("zone") ?? "") ?? TimeZone(identifier: "Africa/Cairo")
        format.dateFormat = "yyyy-MM-dd"
        let today = day == format.string(from: now) ? queue : []
        return Round.start(task: today.first, queue: Array(today.dropFirst()), focusMin: focusMin, shortMin: shortMin,
                           longMin: longMin, longEvery: longEvery, at: now, seq: seq, names: names)
    }
}

private struct FocusPush: Decodable {
    var v, rev: Int
    var phase, taskId, title: String
    var n, of, cycle, stretchMin: Int
    var startedAt, endsAt: Int64
    var left: Double
    var focusMin, shortMin, longMin, longEvery: Int
    var queue: [RoundTask]
    var day: String
    var names, island, notifyOver, notifyRest, quiet: Bool

    var settings: FocusSettings {
        let queue = queue.prefix(3).map { RoundTask(id: $0.id, title: String($0.title.prefix(80)), of: $0.of) }
        return FocusSettings(focusMin: focusMin, shortMin: shortMin, longMin: longMin, longEvery: longEvery,
                             queue: queue, day: day, names: names, island: island, notifyOver: notifyOver,
                             notifyRest: notifyRest, quiet: quiet)
    }

    var valid: Bool {
        v == 1 && rev >= 0 && [focusMin, shortMin, longMin, longEvery].allSatisfy { (1...Int(Int32.max)).contains($0) }
            && settings.queue.allSatisfy { $0.of > 0 && $0.of <= Int32.max }
    }

    func round(replacing old: Round?, seq: Int) -> Round? {
        guard let phase = Phase(rawValue: phase), phase != .finished, n > 0, of >= n, of <= Int32.max,
              cycle > 0, cycle <= longEvery, stretchMin > 0, stretchMin <= Int32.max,
              (phase != .focus && phase != .paused) || startedAt > 0,
              (phase != .focus && phase != .rest) || endsAt > 0,
              left >= 0, left <= Double(stretchMin) * 60 else { return nil }
        let start = startedAt > 0 ? Date(timeIntervalSince1970: Double(startedAt) / 1000) : nil
        let end = endsAt > 0 ? Date(timeIntervalSince1970: Double(endsAt) / 1000) : nil
        let samePress = old?.phase == phase && old?.n == n && old?.taskId == taskId
            && old?.startedAt == start && old?.last == (n >= of)
        return Round(id: old?.id ?? UUID().uuidString, seq: samePress ? old?.seq ?? seq : seq, phase: phase,
                     taskId: taskId, title: title, queue: settings.queue, n: n, of: of, cycle: cycle, startedAt: start,
                     endsAt: end, left: left, stretchMin: stretchMin, focusMin: focusMin, shortMin: shortMin,
                     longMin: longMin, longEvery: longEvery, moreMin: 5, names: names, test: false,
                     logged: phase != .focus && phase != .paused, ticked: false)
    }
}

private struct KeptFocus: Codable, Equatable {
    var round: Round?
    var rev = 0
    var settings = FocusSettings()
    var activityID: String?

    var showsIsland: Bool { round?.test == true || settings.island }
    var notifiesOver: Bool { round?.test == true || settings.notifyOver }
    var notifiesRest: Bool { round?.test == true || settings.notifyRest }
    var quiet: Bool { round?.test != true && settings.quiet }
}

@MainActor
final class RoundKeeper {
    static let shared = RoundKeeper()

    private var kept = Store.keptFocus(KeptFocus.self) ?? KeptFocus()
    private var pendingChange: Task<Void, Never>?
    private let notifications = UNUserNotificationCenter.current()
    private let delegate = FocusNotificationDelegate()
    private var watchedID: String?
    private var watch: Task<Void, Never>?
    private let noticeID = "kf-island"
    private var lastDeliveredSeq: Int?

    private init() {}

    func launch() {
        RoundIntent.run = { await RoundKeeper.shared.handle($0, seq: $1, source: $2) }
        FocusIntent.run = { await RoundKeeper.shared.widget($0, id: $1) }
        StartFocusIntent.run = { await RoundKeeper.shared.start(source: $0) }
        install()
        FocusChecks.shared.launch(kept: kept.round)
        NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { _ in
            Task { @MainActor in await RoundKeeper.shared.refresh() }
        }
        NotificationCenter.default.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { _ in
            Task { @MainActor in await RoundKeeper.shared.leaving() }
        }
        Task { await refresh() }
    }

    func install() {
        guard notifications.delegate !== delegate else { return }
        delegate.previous = notifications.delegate
        notifications.delegate = delegate
    }

    // The page plans its own reminders as it goes to the background, and that replaces every notification button.
    private func leaving() async {
        let time = UIApplication.shared.beginBackgroundTask()
        defer { UIApplication.shared.endBackgroundTask(time) }
        install()
        await mergeCategories()
        try? await Task.sleep(for: .seconds(3))
        await mergeCategories()
    }

    func push(_ json: String) async {
        await change {
            if json == "null" { // signed out
                var none = KeptFocus()
                if self.kept.round?.test == true { (none.round, none.activityID) = (self.kept.round, self.kept.activityID) }
                guard self.save(none, forgetting: true) else { return }
                await self.reflect(resetNotice: true)
                return
            }
            guard let push = try? JSONDecoder().decode(FocusPush.self, from: Data(json.utf8)),
                  push.valid else { return }
            // Another rev is a press the page has yet to see, and that press wins. None waiting: one side was reset, follow the page.
            guard push.rev == self.kept.rev || !Store.queue().contains(where: { $0.str("t") == "focus-state" }) else { return }
            let old = self.kept
            var next = old
            next.rev = push.rev
            next.settings = push.settings
            if push.phase == "idle" {
                if old.round?.test != true { next.round = nil }
            } else {
                let real = old.round?.test == true ? nil : old.round
                guard let round = push.round(replacing: real, seq: self.sequence(at: .now)) else { return }
                next.round = round
            }
            if next.round?.id != old.round?.id || !old.showsIsland { next.activityID = nil }
            guard next != old, self.save(next) else { return }
            let started = next.round?.phase == .focus && (next.round?.startedAt != old.round?.startedAt || old.round?.phase == .paused)
            await self.reflect(previous: old, prompt: started)
        }
    }

    func handle(_ order: Order, seq: Int, source: String) async {
        await change {
            await self.handleKept(order, seq: seq, source: source)
        }
    }

    private func handleKept(_ order: Order, seq: Int, source: String, dismissDone: Bool = false) async {
        guard let round = kept.round else {
            FocusChecks.shared.press(order.rawValue, source: source, result: "ignored (no kept round)")
            return
        }
        let now = Date()
        let applied = round.apply(order, seq: seq, at: now)
        let done = order == .done && round.phase != .finished && applied.round?.phase == .finished
        let result = dismissDone && done ? nil : applied.round
        guard result != round else {
            FocusChecks.shared.press(order.rawValue, source: source, result: "ignored (\(seq == round.seq ? round.phase.rawValue : "old sequence"))")
            return
        }
        let tick = done && applied.round?.ticked == true ? round.taskId : nil
        if await transition(to: result, at: now, stretches: applied.stretches, tick: tick,
                            test: round.test, canRequest: source != "notification",
                            changedByPress: result?.seq != round.seq) {
            FocusChecks.shared.press(order.rawValue, source: source, result: "\(round.phase.rawValue) → \(result?.phase.rawValue ?? "ended")")
        }
    }

    func widget(_ type: String, id: String) async {
        await change {
            guard let round = self.kept.round else {
                Store.tick(type, !id.isEmpty ? id : "round")
                WidgetCenter.shared.reloadAllTimelines()
                self.deliver()
                return
            }
            if type == "focus-done" {
                guard id == round.taskId else { return }
                await self.handleKept(.done, seq: round.seq, source: "widget", dismissDone: true)
            } else {
                _ = await self.transition(to: nil, at: .now, test: round.test, canRequest: false)
            }
        }
    }

    func start(source: String) async {
        await change {
            let now = Date()
            let old = self.kept.round
            let settled = old?.settled(at: now)
            if let round = settled?.round {
                switch round.phase {
                case .focus, .rest:
                    FocusChecks.shared.press("Start focus", source: source, result: "already running")
                    return
                case .paused, .restOver:
                    await self.handleKept(round.phase == .paused ? .resume : .startRound, seq: round.seq, source: source)
                    return
                case .over, .finished: break
                }
            }
            let round = self.kept.settings.start(at: now, seq: self.sequence(at: now))
            let stretches = old?.test == true ? [] : settled?.stretches ?? []
            if await self.transition(to: round, at: now, stretches: stretches, test: false, canRequest: true) {
                FocusChecks.shared.press("Start focus", source: source, result: "started")
            }
        }
    }

    func startTest() async {
        await change {
            let now = Date()
            let round = Round.start(task: RoundTask(id: "", title: "Island check", of: 2),
                                    queue: [RoundTask(id: "", title: "Second check", of: 1)],
                                    focusMin: 1, shortMin: 1, longMin: 1, longEvery: 4, at: now,
                                    seq: self.sequence(at: now), moreMin: 1, names: true, test: true)
            _ = await self.transition(to: round, at: now, test: true, canRequest: true)
        }
    }

    func endTest() async {
        await change {
            guard self.kept.round?.test == true else { return }
            _ = await self.transition(to: nil, at: .now, test: true, canRequest: false)
            FocusChecks.shared.note("Check ended")
        }
    }

    func refresh() async {
        await change {
            self.install()
            await self.noteDelivered()
            let now = Date()
            if let round = self.kept.round {
                let settled = round.settled(at: now)
                if settled.round != round {
                    _ = await self.transition(to: settled.round, at: now, stretches: settled.stretches,
                                              test: round.test, canRequest: false, changedByPress: false)
                    return
                }
            }
            await self.reflect(canRequest: self.active)
        }
    }

    private func transition(to round: Round?, at now: Date, stretches: [Stretch] = [], tick: String? = nil,
                            test: Bool, canRequest: Bool, changedByPress: Bool = true) async -> Bool {
        let old = kept
        var next = old
        next.round = round
        if round?.id != old.round?.id { next.activityID = nil }
        var ops = [JSON]()
        let at = Self.ms(now)
        if !test {
            next.rev += 1
            ops = stretches.map { ["t": "focus-log", "id": $0.taskId, "at": Self.ms($0.startedAt), "min": $0.min, "early": $0.early] }
            if let tick {
                next.settings.queue.removeAll { $0.id == tick }
                ops.append(["t": "task", "id": tick, "at": at])
            }
            ops.append(["t": "focus-state", "id": "", "at": at, "rev": next.rev, "focus": Self.pageFocus(round)])
        }
        guard save(next, ops: ops) else { return false }
        if let oldRound = old.round, !changedByPress || !stretches.isEmpty {
            if oldRound.phase == .rest || stretches.contains(where: { !$0.early }) {
                FocusChecks.shared.note(oldRound.phase == .rest ? "Break over" : "Round \(oldRound.n) ran out")
            }
        }
        let prompt = changedByPress && round?.phase == .focus && (round?.startedAt != old.round?.startedAt || old.round?.phase == .paused)
        await reflect(previous: old, canRequest: canRequest || active, prompt: prompt, resetNotice: changedByPress)
        return true
    }

    private func save(_ next: KeptFocus, ops: [JSON] = [], forgetting: Bool = false) -> Bool {
        let widget = Self.widgetFocus(next)
        if !Store.saveFocus(next, widget: widget, ops: ops, forgetting: forgetting), Store.folder != nil {
            FocusChecks.shared.note("Could not save the kept round")
            return false
        }
        kept = next
        return true
    }

    private func reflect(previous: KeptFocus? = nil, canRequest: Bool = true, prompt: Bool = false, resetNotice: Bool = false) async {
        if resetNotice {
            await noteDelivered()
            notifications.removeDeliveredNotifications(withIdentifiers: [noticeID])
        }
        await updateActivity(canRequest: canRequest)
        if prompt && active { await requestPermission() }
        if previous == nil || resetNotice || noticeKey(previous!) != noticeKey(kept) {
            await planNotice()
        }
        WidgetCenter.shared.reloadAllTimelines()
        deliver()
    }

    private var active: Bool { UIApplication.shared.applicationState == .active }
    private func deliver() {
        if active { NotificationCenter.default.post(name: .kfFocusQueue, object: nil) }
    }

    private func sequence(at now: Date) -> Int { max(Int(Self.ms(now)), (kept.round?.seq ?? 0) + 1) }

    // ActivityKit and notifications both suspend. Keep the sequence check, writes and side effects ordered.
    private func change(_ work: @escaping @MainActor () async -> Void) async {
        let previous = pendingChange
        let task = Task {
            await previous?.value
            await work()
        }
        pendingChange = task
        await task.value
    }

    private func updateActivity(canRequest: Bool) async {
        let activities = Activity<RoundAttributes>.activities
            .filter { $0.activityState == .active || $0.activityState == .stale }
            .sorted { $0.content.state.seq > $1.content.state.seq }
        let round = kept.round
        let show = kept.showsIsland && round != nil && !(active && round?.phase == .finished)
        let current = show ? activities.first { $0.attributes.id == round?.id } : nil
        for activity in activities where activity.id != current?.id {
            await activity.end(nil, dismissalPolicy: .immediate)
            FocusChecks.shared.island(activity.id, state: activity.activityState)
        }
        guard show, let round else { return }
        let content = ActivityContent(state: round.activityView, staleDate: round.endsAt)
        if let current {
            observe(current)
            if current.content.state != content.state || current.content.staleDate != content.staleDate {
                await current.update(content)
            }
            if kept.activityID != current.id { remember(current) }
        } else if canRequest && kept.activityID == nil, round.phase != .finished {
            let details = "areActivitiesEnabled=\(ActivityAuthorizationInfo().areActivitiesEnabled), shared folder \(Store.folder == nil ? "missing" : "available")"
            do {
                let activity = try Activity<RoundAttributes>.request(attributes: RoundAttributes(id: round.id), content: content, pushType: nil)
                remember(activity)
                FocusChecks.shared.note("Island started (\(details))")
                observe(activity)
            } catch {
                FocusChecks.shared.note("Island start failed: \(String(reflecting: error)) (\(details))")
            }
        }
    }

    private func remember(_ activity: Activity<RoundAttributes>) {
        var next = kept
        next.activityID = activity.id
        _ = save(next)
    }

    private func observe(_ activity: Activity<RoundAttributes>) {
        FocusChecks.shared.island(activity.id, state: activity.activityState)
        guard watchedID != activity.id else { return }
        watch?.cancel()
        watchedID = activity.id
        watch = Task {
            for await state in activity.activityStateUpdates {
                FocusChecks.shared.island(activity.id, state: state)
            }
        }
    }

    private func requestPermission() async {
        guard await notifications.notificationSettings().authorizationStatus == .notDetermined, active else { return }
        do {
            let granted = try await notifications.requestAuthorization(options: [.alert, .sound])
            FocusChecks.shared.note("Notification permission \(granted ? "granted" : "denied")")
        } catch {
            FocusChecks.shared.note("Notification permission error: \(String(reflecting: error))")
        }
    }

    private struct Notice: Equatable {
        var end: Date
        var seq: Int
        var title, body, category: String
        var quiet, test: Bool
    }

    private func noticeKey(_ kept: KeptFocus) -> Notice? {
        guard let round = kept.round, let end = round.endsAt else { return nil }
        let rest = round.phase == .rest
        guard rest ? kept.notifiesRest : kept.notifiesOver else { return nil }
        let category = rest ? "REST" : (round.last ? "LAST" : "OVER") + (round.test ? "_TEST" : "")
        return Notice(end: end, seq: round.seq, title: rest ? "Break over" : "Round \(round.n) done",
                      body: round.displayTitle, category: "KF_ISLAND_\(category)", quiet: kept.quiet, test: round.test)
    }

    private func planNotice() async {
        notifications.removePendingNotificationRequests(withIdentifiers: [noticeID])
        guard let notice = noticeKey(kept), notice.end > Date() else { return }
        await mergeCategories()
        let content = UNMutableNotificationContent()
        content.title = notice.title
        content.body = notice.body
        content.sound = notice.quiet ? nil : .default
        content.interruptionLevel = .active
        content.categoryIdentifier = notice.category
        content.userInfo = ["seq": notice.seq, "test": notice.test]
        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: max(1, notice.end.timeIntervalSinceNow), repeats: false)
        do {
            try await notifications.add(UNNotificationRequest(identifier: noticeID, content: content, trigger: trigger))
        } catch {
            FocusChecks.shared.note("Notification scheduling error: \(String(reflecting: error))")
        }
    }

    private func mergeCategories() async {
        func category(_ suffix: String, _ buttons: [(Order, String)]) -> UNNotificationCategory {
            UNNotificationCategory(identifier: "KF_ISLAND_\(suffix)", actions: buttons.map { order, title in
                UNNotificationAction(identifier: order.rawValue, title: title, options: [])
            }, intentIdentifiers: [], options: [])
        }
        let categories = [
            category("OVER", [(.startBreak, "Start break"), (.more, "5 more min")]),
            category("LAST", [(.done, "Done"), (.more, "5 more min")]),
            category("OVER_TEST", [(.startBreak, "Start break"), (.more, "1 more min")]),
            category("LAST_TEST", [(.done, "Done"), (.more, "1 more min")]),
            category("REST", [(.startRound, "Start round")]),
        ]
        let existing = await notifications.notificationCategories()
        notifications.setNotificationCategories(Set(existing.filter { !$0.identifier.hasPrefix("KF_ISLAND_") } + categories))
    }

    private func noteDelivered() async {
        for notice in await notifications.deliveredNotifications() { noticeShown(notice.request.content) }
    }

    fileprivate func noticeShown(_ content: UNNotificationContent) {
        guard content.categoryIdentifier.hasPrefix("KF_ISLAND_"), let seq = content.userInfo["seq"] as? Int,
              lastDeliveredSeq != seq else { return }
        lastDeliveredSeq = seq
        FocusChecks.shared.note("Notification shown: \(content.title)")
    }

    fileprivate func present(_ content: UNNotificationContent) -> UNNotificationPresentationOptions {
        guard let round = kept.round, content.userInfo["seq"] as? Int == round.seq else { return [] }
        if round.test {
            noticeShown(content)
            return [.banner, .sound]
        }
        FocusChecks.shared.note("Notification received in the app: \(content.title)")
        return []
    }

    private static func ms(_ date: Date) -> Int64 { Int64((date.timeIntervalSince1970 * 1000).rounded()) }

    private static func pageFocus(_ round: Round?) -> JSON {
        let phase = round?.phase
        let inStretch = phase == .focus || phase == .paused
        return ["phase": phase?.rawValue ?? "idle", "taskId": round?.taskId ?? "", "n": round?.n ?? 1, "of": round?.of ?? 1,
                "cycle": round?.cycle ?? 1, "startedAt": inStretch ? round?.startedAt.map(ms) ?? 0 : 0,
                "endsAt": round?.endsAt.map(ms) ?? 0, "left": Int(ceil(round?.left ?? 0)), "stretchMin": round?.stretchMin ?? 1]
    }

    private static func widgetFocus(_ kept: KeptFocus) -> JSON {
        guard let round = kept.round, round.phase != .finished else {
            return ["state": "idle", "mode": "idle", "endsAt": 0, "breakEndsAt": 0, "left": 0,
                    "round": 0, "rounds": 1, "roundMin": kept.settings.focusMin, "segments": [JSON](), "taskId": ""]
        }
        let rest = round.phase == .rest || round.phase == .restOver
        return ["state": round.endsAt == nil ? "paused" : "running", "mode": rest ? "break" : "focus",
                "endsAt": rest ? 0 : round.endsAt.map(ms) ?? 0, "breakEndsAt": rest ? round.endsAt.map(ms) ?? 0 : 0,
                "left": Int(ceil(round.left)), "round": round.n, "rounds": round.of, "roundMin": round.stretchMin,
                "segments": round.segments.map { ["kind": $0.focus ? "focus" : "break", "min": $0.minutes, "state": $0.state] as JSON },
                "taskId": round.taskId]
    }
}

extension Notification.Name {
    static let kfFocusQueue = Notification.Name("kfFocusQueue")
}

private final class FocusNotificationDelegate: NSObject, UNUserNotificationCenterDelegate {
    weak var previous: UNUserNotificationCenterDelegate?

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping @Sendable (UNNotificationPresentationOptions) -> Void) {
        let content = notification.request.content
        guard content.categoryIdentifier.hasPrefix("KF_ISLAND_") else {
            if previous?.userNotificationCenter?(center, willPresent: notification, withCompletionHandler: completionHandler) == nil {
                completionHandler([])
            }
            return
        }
        Task { @MainActor in
            completionHandler(RoundKeeper.shared.present(content))
            // With the app open the page ends its own round, and may start the break itself.
            if content.userInfo["test"] as? Bool == true { await RoundKeeper.shared.refresh() }
        }
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                withCompletionHandler completionHandler: @escaping @Sendable () -> Void) {
        let content = response.notification.request.content
        guard content.categoryIdentifier.hasPrefix("KF_ISLAND_") else {
            if later(center, response) { return completionHandler() }
            if previous?.userNotificationCenter?(center, didReceive: response, withCompletionHandler: completionHandler) == nil {
                completionHandler()
            }
            return
        }
        Task { @MainActor in
            RoundKeeper.shared.noticeShown(content)
            if let order = Order(rawValue: response.actionIdentifier), let seq = content.userInfo["seq"] as? Int {
                await RoundKeeper.shared.handle(order, seq: seq, source: "notification")
            } else {
                await RoundKeeper.shared.refresh()
            }
            completionHandler()
        }
    }

    /// A reminder's Done, In 10 min, In 1 hour and Tomorrow, with the app closed or asleep: queued for the page as a
    /// widget's tick is, and the phone itself reminds again. Also a press that started the app, before the page can hear it.
    private func later(_ center: UNUserNotificationCenter, _ response: UNNotificationResponse) -> Bool {
        guard Store.folder != nil, let extra = response.notification.request.content.userInfo["cap_extra"] as? JSON else { return false }
        let action = response.actionIdentifier, ids = extra["taskIds"] as? [String] ?? []
        let again: [String: TimeInterval] = ["snooze10": 600, "snooze60": 3600]
        if !ids.isEmpty, action == "done" || action == "tomorrow" || again[action] != nil {
            if action == "done" { ids.forEach { Store.tick("task", $0) } } else { Store.tick(action, ids.joined(separator: ",")) }
            if let wait = again[action] {
                // The same numeric id: the page's next plan replaces it with its own.
                let content = response.notification.request.content.mutableCopy() as! UNMutableNotificationContent
                // "Call the supplier · in 50 min" would be wrong by then: the time itself is in the line below.
                content.title = content.title.replacingOccurrences(of: #" · (in \d+ min|now)$"#, with: "", options: .regularExpression)
                center.add(UNNotificationRequest(identifier: response.notification.request.identifier, content: content,
                                                 trigger: UNTimeIntervalNotificationTrigger(timeInterval: wait, repeats: false)))
            }
            Task { @MainActor in
                WidgetCenter.shared.reloadAllTimelines()
                if UIApplication.shared.applicationState == .active { NotificationCenter.default.post(name: .kfFocusQueue, object: nil) }
            }
            return true
        }
        guard previous == nil, action != UNNotificationDismissActionIdentifier, var url = URLComponents(string: extra.str("url").isEmpty ? "/today" : extra.str("url"))
        else { return false }
        if action != UNNotificationDefaultActionIdentifier, action != "open" {
            url.queryItems = (url.queryItems ?? []) + [URLQueryItem(name: "kfAction", value: action), URLQueryItem(name: "kfTasks", value: ids.joined(separator: ","))]
        }
        Store.setRoute(url.string ?? "/today")
        Task { @MainActor in NotificationCenter.default.post(name: .kfRoute, object: nil) }
        return true
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, openSettingsFor notification: UNNotification?) {
        guard notification?.request.content.categoryIdentifier.hasPrefix("KF_ISLAND_") != true else { return }
        previous?.userNotificationCenter?(center, openSettingsFor: notification)
    }
}

struct FocusShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent: StartFocusIntent(),
                    phrases: ["Start focus in \(.applicationName)", "Start a focus round in \(.applicationName)"],
                    shortTitle: "Start focus", systemImageName: "timer")
    }
}
