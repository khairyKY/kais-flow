import Foundation

enum Phase: String, Codable, Hashable {
    case focus, paused, over, rest, restOver, finished
}

enum Order: String {
    case pause, resume, done, more, startBreak, skip, startRound, startNext, finish
}

struct RoundTask: Codable, Hashable {
    var id, title: String
    var of: Int
}

struct Stretch: Equatable {
    var taskId: String
    var startedAt: Date
    var min: Int
    var early: Bool
}

struct Round: Codable, Hashable {
    var id: String
    var seq: Int
    var phase: Phase
    var taskId, title: String
    var queue: [RoundTask]
    var n, of, cycle: Int
    var startedAt, endsAt: Date?
    var left: Double
    var stretchMin, focusMin, shortMin, longMin, longEvery, moreMin: Int
    var names, test, logged, ticked: Bool

    var last: Bool { n >= of }
    var restMin: Int { cycle >= longEvery ? longMin : shortMin }
    var full: Double { Double(phase == .rest || phase == .restOver ? restMin : stretchMin) * 60 }
    var displayTitle: String { names && !title.isEmpty ? title : "Focus" }
    var displayNext: String {
        guard names, let next = queue.first, !next.title.isEmpty else { return "Next task" }
        return next.title
    }

    static func start(task: RoundTask?, queue: [RoundTask], focusMin: Int, shortMin: Int, longMin: Int, longEvery: Int,
                      at: Date, seq: Int, moreMin: Int = 5, names: Bool = false, test: Bool = false) -> Round {
        Round(id: UUID().uuidString, seq: seq, phase: .focus, taskId: task?.id ?? "", title: task?.title ?? "",
              queue: queue, n: 1, of: task?.of ?? 1, cycle: 1, startedAt: at,
              endsAt: at.addingTimeInterval(Double(focusMin) * 60), left: 0,
              stretchMin: focusMin, focusMin: focusMin, shortMin: shortMin, longMin: longMin, longEvery: longEvery,
              moreMin: moreMin, names: names, test: test, logged: false, ticked: false)
    }

    func settled(at now: Date) -> (round: Round, stretches: [Stretch]) {
        guard let endsAt, endsAt <= now, phase == .focus || phase == .rest else { return (self, []) }
        var round = self
        let stretch = phase == .focus ? round.endStretch(minutes: stretchMin, early: false) : nil
        round.phase = phase == .focus ? .over : .restOver
        round.endsAt = nil
        return (round, stretch.map { [$0] } ?? [])
    }

    func apply(_ order: Order, seq: Int, at now: Date) -> (round: Round?, stretches: [Stretch]) {
        var (round, stretches) = settled(at: now)
        guard seq == self.seq else { return (round, stretches) }
        switch (order, round.phase) {
        case (.pause, .focus):
            guard let endsAt = round.endsAt else { return (round, stretches) }
            round.phase = .paused
            round.left = endsAt.timeIntervalSince(now)
            round.endsAt = nil
        case (.resume, .paused):
            round.phase = .focus
            round.endsAt = now.addingTimeInterval(round.left)
            round.left = 0
        case (.done, .focus), (.done, .paused), (.done, .over):
            if round.phase != .over {
                let left = round.endsAt?.timeIntervalSince(now) ?? round.left
                let minutes = Int(ceil(max(0, min(round.full, round.full - left)) / 60))
                if let stretch = round.endStretch(minutes: minutes, early: true) { stretches.append(stretch) }
            }
            round.phase = .finished
            round.endsAt = nil
            round.left = 0
            round.ticked = !round.taskId.isEmpty
        case (.more, .over):
            round.beginFocus(minutes: moreMin, at: now)
        case (.startBreak, .over) where !round.last:
            round.phase = .rest
            round.endsAt = now.addingTimeInterval(Double(round.restMin) * 60)
        case (.skip, .rest), (.startRound, .restOver):
            round.n += 1
            round.cycle = round.cycle >= longEvery ? 1 : round.cycle + 1
            round.beginFocus(minutes: focusMin, at: now)
        case (.startNext, .finished) where !round.queue.isEmpty:
            let next = round.queue.removeFirst()
            round.taskId = next.id
            round.title = next.title
            round.of = next.of
            round.n = 1
            round.cycle = 1
            round.beginFocus(minutes: focusMin, at: now)
        case (.finish, .finished):
            return (nil, stretches)
        default:
            return (round, stretches)
        }
        round.seq += 1
        return (round, stretches)
    }

    private mutating func endStretch(minutes: Int, early: Bool) -> Stretch? {
        guard !logged, let startedAt else { return nil }
        logged = true
        return Stretch(taskId: taskId, startedAt: startedAt, min: minutes, early: early)
    }

    private mutating func beginFocus(minutes: Int, at now: Date) {
        phase = .focus
        startedAt = now
        endsAt = now.addingTimeInterval(Double(minutes) * 60)
        stretchMin = minutes
        left = 0
        logged = false
        ticked = false
    }

    // Store identifiers and the real queue stay out of the Live Activity payload.
    var activityView: Round {
        var view = self
        view.id = ""
        view.taskId = ""
        view.title = Self.activityTitle(displayTitle, fallback: "Focus")
        view.queue = queue.isEmpty ? [] : [RoundTask(id: "", title: Self.activityTitle(displayNext, fallback: "Next task"), of: 1)]
        return view
    }

    private static func activityTitle(_ title: String, fallback: String) -> String {
        // Keep even multi-scalar characters and JSON escaping well inside ActivityKit's 4 KB budget.
        let trimmed = title.prefix(80).prefix { $0.utf8.count <= 32 }
        let bounded = String(String.UnicodeScalarView(Array(trimmed.unicodeScalars.prefix(100))))
        return bounded.isEmpty ? fallback : bounded
    }

    struct Segment {
        var index, minutes: Int
        var state: String
        var focus: Bool { index.isMultiple(of: 2) }
    }

    var segments: [Segment] {
        let isRest = phase == .rest || phase == .restOver
        let count = of * 2 - 1
        let current = (n - 1) * 2 + (isRest ? 1 : 0)
        let start = max(0, min(count - 9, current - 4))
        return (start..<min(count, start + 9)).map { index in
            let offset = index / 2 - (n - 1)
            let position = (cycle - 1 + offset) % longEvery
            let long = (position < 0 ? position + longEvery : position) == longEvery - 1
            let minutes = index.isMultiple(of: 2) ? (index == current ? stretchMin : focusMin) : (long ? longMin : shortMin)
            let state = index < current || (index == current && phase == .finished) ? "kept" : index == current ? "now" : "todo"
            return Segment(index: index, minutes: minutes, state: state)
        }
    }
}
