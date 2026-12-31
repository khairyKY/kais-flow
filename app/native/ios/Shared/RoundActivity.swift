import ActivityKit
import AppIntents

struct RoundAttributes: ActivityAttributes {
    typealias ContentState = Round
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
