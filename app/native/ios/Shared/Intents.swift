import AppIntents
import WidgetKit

/// A tick on a widget (a task, the goal, a routine, focus Stop / Done): drawn now, applied by the app when
/// it next runs (Store.tick). In both targets, as App Intents asks.
struct TickIntent: AppIntent {
    static let title: LocalizedStringResource = "Tick"
    static let isDiscoverable = false

    @Parameter(title: "Type") var type: String
    @Parameter(title: "Id") var id: String

    init() {}
    init(_ type: String, _ id: String) {
        self.type = type
        self.id = id
    }

    func perform() async throws -> some IntentResult {
        Store.tick(type, id)
        WidgetCenter.shared.reloadAllTimelines()
        return .result()
    }
}

/// A button on a small or Lock Screen widget that opens the app at a route (iOS allows links only on larger ones).
struct OpenIntent: AppIntent {
    static let title: LocalizedStringResource = "Open Kai’s Flow"
    static let isDiscoverable = false
    static let openAppWhenRun = true

    @Parameter(title: "Path") var path: String

    init() {}
    init(_ path: String) { self.path = path }

    /// Runs in the app.
    @MainActor
    func perform() async throws -> some IntentResult {
        Store.setRoute(path)
        NotificationCenter.default.post(name: .kfRoute, object: nil)
        return .result()
    }
}

extension Notification.Name {
    static let kfRoute = Notification.Name("kfRoute")
}
