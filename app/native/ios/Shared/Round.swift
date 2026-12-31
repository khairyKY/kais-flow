import Foundation

enum Phase: String, Codable, Hashable {
    case focus, paused, over, rest, restOver, finished
}

enum Order: String {
    case pause, resume, done, more, startBreak, skip, startRound, startNext, finish
}

struct Round: Codable, Hashable {
    var id: String
    var seq: Int
    var phase: Phase
    var title, next: String
    var n, of: Int
    var endsAt: Date?
    var left: Double
    var focusMin, breakMin, moreMin: Int
    var full: Double

    static func start(title: String, next: String, of: Int, focusMin: Int, breakMin: Int, moreMin: Int,
                      at: Date, seq: Int = 0) -> Round {
        let full = Double(focusMin) * 60
        return Round(id: UUID().uuidString, seq: seq, phase: .focus, title: title, next: next, n: 1, of: of,
                     endsAt: at.addingTimeInterval(full), left: 0, focusMin: focusMin, breakMin: breakMin,
                     moreMin: moreMin, full: full)
    }

    func settled(at now: Date) -> Round {
        guard let endsAt, endsAt <= now else { return self }
        var round = self
        switch phase {
        case .focus: round.phase = n == of ? .finished : .over
        case .rest: round.phase = .restOver
        default: return self
        }
        round.endsAt = nil
        return round
    }

    func apply(_ order: Order, seq: Int, at now: Date) -> Round? {
        var round = settled(at: now)
        guard seq == self.seq else { return round }
        switch (order, round.phase) {
        case (.pause, .focus):
            guard let endsAt = round.endsAt else { return round }
            round.phase = .paused
            round.left = endsAt.timeIntervalSince(now)
            round.endsAt = nil
        case (.resume, .paused):
            round.phase = .focus
            round.endsAt = now.addingTimeInterval(round.left)
            round.left = 0
        case (.done, .focus), (.done, .paused), (.done, .over):
            round.phase = .finished
            round.endsAt = nil
            round.left = 0
        case (.more, .over):
            round.begin(.focus, minutes: moreMin, at: now)
        case (.startBreak, .over):
            round.begin(.rest, minutes: breakMin, at: now)
        case (.skip, .rest), (.startRound, .restOver):
            round.n += 1
            round.begin(.focus, minutes: focusMin, at: now)
        case (.startNext, .finished):
            return Self.start(title: next, next: next, of: of, focusMin: focusMin, breakMin: breakMin,
                              moreMin: moreMin, at: now, seq: seq + 1)
        case (.finish, _):
            return nil
        default:
            return round
        }
        round.seq += 1
        return round
    }

    private mutating func begin(_ phase: Phase, minutes: Int, at now: Date) {
        self.phase = phase
        full = Double(minutes) * 60
        endsAt = now.addingTimeInterval(full)
        left = 0
    }
}
