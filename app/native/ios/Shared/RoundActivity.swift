import ActivityKit
import AppIntents

struct RoundAttributes: ActivityAttributes {
    typealias ContentState = Round
    var id: String
}

struct RoundIntent: LiveActivityIntent {
    static let title: LocalizedStringResource = "Focus round"
    static let isDiscoverable = false
    @MainActor static var run: (@MainActor (Order, Int, String) async -> Void)?

    @Parameter(title: "Order") var order: String
    @Parameter(title: "Sequence") var seq: Int

    init() {}
    init(_ order: Order, _ seq: Int) {
        self.order = order.rawValue
        self.seq = seq
    }

    @MainActor
    func perform() async throws -> some IntentResult {
        if let order = Order(rawValue: order) {
            await Self.run?(order, seq, "island")
        }
        return .result()
    }
}

/// Stop and Done on the Focus widget. A LiveActivityIntent so that it runs in the app, which keeps the round.
struct FocusIntent: LiveActivityIntent {
    static let title: LocalizedStringResource = "Focus"
    static let isDiscoverable = false
    @MainActor static var run: (@MainActor (String, String) async -> Void)?

    @Parameter(title: "Type") var type: String
    @Parameter(title: "Id") var id: String

    init() {}
    init(_ type: String, _ id: String) {
        self.type = type
        self.id = id
    }

    @MainActor
    func perform() async throws -> some IntentResult {
        await Self.run?(type, id)
        return .result()
    }
}

/// For the Action button, Control Center, Shortcuts and Siri.
struct StartFocusIntent: LiveActivityIntent {
    static let title: LocalizedStringResource = "Start focus"
    static let description = IntentDescription("Starts a focus round on the next task of your day.")
    @MainActor static var run: (@MainActor (String) async -> Void)?

    @MainActor
    func perform() async throws -> some IntentResult {
        await Self.run?("shortcut")
        return .result()
    }
}
