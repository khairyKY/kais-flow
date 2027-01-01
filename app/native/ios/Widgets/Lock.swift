import SwiftUI
import WidgetKit

struct LockFace: View {
    let kind: String
    let family: WidgetFamily
    let day: Day?

    var body: some View {
        switch family {
        case .accessoryRectangular:
            rectangle.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
                .foregroundStyle(.primary).widgetURL(.kf(path))
        case .accessoryCircular:
            disc.foregroundStyle(.primary).widgetURL(.kf(path))
        case .accessoryInline:
            inline.sf(15, .semibold).lineLimit(1).minimumScaleFactor(0.75).widgetURL(.kf(path))
        default:
            EmptyView()
        }
    }

    private var goal: JSON? {
        guard let goal = day?.goal, goal.bool("done") || !goal.str("title").isEmpty else { return nil }
        return goal
    }

    private var next: JSON? {
        guard let block = day?.upcoming.first, !block.str("title").isEmpty else { return nil }
        return block
    }

    private var date: (item: JSON, days: Int)? {
        guard let day, let item = day.j.obj("countdown"), !item.str("title").isEmpty else { return nil }
        let at = item.ms("at")
        guard at > 0, at >= day.midnight(day.now) else { return nil }
        return (item, day.daysUntil(at))
    }

    private var path: String {
        switch kind {
        case "goal":
            let id = goal?.str("id") ?? ""
            return id.isEmpty ? "/today" : Day.open(task: id)
        case "next":
            if let day, let next { return day.open(block: next) }
            return "/calendar"
        case "countdown":
            if let day, let date {
                let route = date.item.str("route")
                return route.isEmpty ? "/calendar?date=" + day.day(date.item.ms("at")) : route
            }
            return "/calendar"
        case "focus":
            if let day, LockRound(day) == nil { return "/focus?kfAction=focus-start" }
            return "/focus"
        case "daybar": return "/calendar"
        case "capture": return "/today?kfAction=capture"
        case "paper": return "/today?kfAction=paper"
        case "streak": return "/routines"
        case "inbox": return "/inbox"
        default: return "/today"
        }
    }

    @ViewBuilder private var rectangle: some View {
        if let day {
            switch kind {
            case "goal": goalFace(day)
            case "top": topFace(day)
            case "next": nextFace(day)
            case "countdown": dateFace(day)
            case "focus": focusFace(day)
            case "daybar": dayBar(day)
            default: EmptyView()
            }
        } else {
            Text("Open Kai’s Flow").quiet()
        }
    }

    @ViewBuilder private var inline: some View {
        if let day {
            switch kind {
            case "goal":
                if let goal, goal.bool("done") {
                    SwiftUI.Label("Goal done", systemImage: "star.fill").widgetAccentable()
                } else if let goal {
                    SwiftUI.Label(goal.str("title"), systemImage: "star.fill").privacySensitive().widgetAccentable()
                } else {
                    Text("No goal yet")
                }
            case "next":
                if let next {
                    let title = "\(day.hmc(next.ms("start"))) \(next.str("title"))"
                    SwiftUI.Label(title, systemImage: "clock").privacySensitive().widgetAccentable()
                } else {
                    Text("Nothing more today")
                }
            case "countdown":
                if let date {
                    let title = date.item.str("title")
                    let text = date.days > 1 ? "\(date.days) days to \(title)" : "\(dateValue(date.days)): \(title)"
                    SwiftUI.Label(text, systemImage: "calendar").privacySensitive().widgetAccentable()
                } else {
                    Text("Nothing ahead")
                }
            default: EmptyView()
            }
        } else {
            Text("Open Kai’s Flow")
        }
    }

    private func goalFace(_ day: Day) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            goalHeader(day)
            if let goal {
                if goal.bool("done") {
                    Text("Goal done").sf(15, .semibold).lineLimit(1).widgetAccentable()
                } else {
                    let time = day.times(goal)
                    HStack(spacing: 6) {
                        Tick(done: false, goal: true, size: 20, type: "task", id: goal.str("id"))
                        Text(goal.str("title")).sf(15, .semibold).lineLimit(time.isEmpty ? 2 : 1)
                            .privacySensitive().widgetAccentable()
                    }
                    if !time.isEmpty { Text(time).quiet().monospacedDigit().minimumScaleFactor(0.8) }
                }
            } else {
                Text("No goal yet").quiet(15)
            }
        }
    }

    private func goalHeader(_ day: Day) -> some View {
        HStack(spacing: 4) {
            Image(systemName: "star.fill").sf(11, .semibold).accessibilityHidden(true)
            Text("Goal").sf(12, .semibold).lineLimit(1)
            Spacer(minLength: 4)
            Stale(day: day)
        }
    }

    @ViewBuilder private func topFace(_ day: Day) -> some View {
        let top = day.top3.filter { !$0.str("title").isEmpty }.prefix(3)
        if top.isEmpty {
            Text("No Top 3 yet").quiet(15)
        } else {
            VStack(alignment: .leading, spacing: 1) {
                ForEach(Array(top.enumerated()), id: \.offset) { _, item in
                    topRow(item)
                }
            }
        }
    }

    private func topRow(_ item: JSON) -> some View {
        HStack(spacing: 6) {
            Tick(done: item.bool("done"), size: 15, type: "task", id: item.str("id"))
            Text(item.str("title")).sf(15, .semibold).lineLimit(1).privacySensitive().widgetAccentable()
        }
        .frame(height: 22)
    }

    @ViewBuilder private func nextFace(_ day: Day) -> some View {
        if let next {
            let start = next.ms("start"), end = next.ms("end")
            VStack(alignment: .leading, spacing: 0) {
                Text("Next at \(day.hmc(start))").sf(13, .semibold).lineLimit(1).minimumScaleFactor(0.8)
                Text(next.str("title")).sf(15, .semibold).lineLimit(1).privacySensitive().widgetAccentable()
                Text(shortRange(day, start, end)).quiet().monospacedDigit().minimumScaleFactor(0.8)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.leading, 10)
            .overlay(alignment: .leading) { Capsule().fill(Color.primary).frame(width: 3).accessibilityHidden(true) }
        } else {
            Text("Nothing more today").quiet(15)
        }
    }

    private func shortRange(_ day: Day, _ start: Int64, _ end: Int64) -> String {
        let time = day.hmc(start)
        return end > start ? time + " – " + day.hmc(end) : time
    }

    @ViewBuilder private func dateFace(_ day: Day) -> some View {
        if let date {
            VStack(alignment: .leading, spacing: 1) {
                Text(date.item.str("title")).sf(13, .semibold).foregroundStyle(.secondary).lineLimit(1).privacySensitive()
                Text(dateValue(date.days)).sf(28, .bold).monospacedDigit().lineLimit(1).minimumScaleFactor(0.65).widgetAccentable()
                Text(day.fmt("EEE, MMM d", date.item.ms("at"))).quiet(12).minimumScaleFactor(0.8)
            }
        } else {
            Text("Nothing ahead").quiet(15)
        }
    }

    private func dateValue(_ days: Int) -> String {
        if days == 0 { return "Today" }
        if days == 1 { return "Tomorrow" }
        return "\(days) days"
    }

    private func focusFace(_ day: Day) -> some View {
        let round = LockRound(day)
        return VStack(alignment: .leading, spacing: 1) {
            Text(round?.title ?? "Focus").sf(13, .semibold).lineLimit(1).minimumScaleFactor(0.8)
            if let round {
                focusTime(round, day: day)
                GeometryReader { g in
                    Capsule().fill(Color.secondary.opacity(0.4))
                    Capsule().fill(Color.primary).frame(width: g.size.width * round.part).widgetAccentable()
                }
                .frame(height: 6).accessibilityHidden(true)
            } else {
                Text("Start on your goal").sf(15, .semibold).lineLimit(1).minimumScaleFactor(0.8).widgetAccentable()
            }
        }
    }

    private func focusTime(_ round: LockRound, day: Day) -> some View {
        Group {
            if round.paused { Text(round.time).monospacedDigit() }
            else { Countdown(to: round.end, now: day.now) }
        }
        .sf(28, .bold).lineLimit(1).minimumScaleFactor(0.65).multilineTextAlignment(.leading).widgetAccentable()
    }

    private func dayBar(_ day: Day) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(dayBarTitle(day)).sf(13, .semibold).lineLimit(1).minimumScaleFactor(0.8).widgetAccentable()
            LockDayStrip(day: day)
        }
    }

    private func dayBarTitle(_ day: Day) -> String {
        if let block = day.running { return "Until " + day.hmc(block.ms("end")) }
        if let block = day.upcoming.first { return "Next " + day.hmc(block.ms("start")) }
        return "Day done"
    }

    private var disc: some View {
        ZStack {
            AccessoryWidgetBackground()
            discValue
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    @ViewBuilder private var discValue: some View {
        if kind == "capture" {
            Image(systemName: "plus").sf(34).widgetAccentable().accessibilityLabel("Capture")
        } else if kind == "paper" {
            Image(systemName: "pencil").sf(30).widgetAccentable().accessibilityLabel("Paper page")
        } else if let day {
            if kind == "streak" {
                let days = max(0, day.j.obj("streak")?.int("days") ?? 0)
                discCount("flame.fill", days).accessibilityLabel("Streak, \(days) days")
            } else if kind == "inbox" {
                let count = max(0, day.j.int("inbox"))
                discCount("tray", count, check: count == 0).accessibilityLabel(count == 0 ? "Inbox empty" : "Inbox, \(count) items")
            }
        } else {
            Text("Open Kai’s Flow").sf(11).foregroundStyle(.secondary).multilineTextAlignment(.center)
                .lineLimit(2).minimumScaleFactor(0.8).frame(maxWidth: 60)
        }
    }

    private func discCount(_ icon: String, _ count: Int, check: Bool = false) -> some View {
        VStack(spacing: 0) {
            Image(systemName: icon).sf(20)
            if check {
                Image(systemName: "checkmark").sf(18, .semibold).frame(height: 24).widgetAccentable()
            } else {
                Text("\(count)").sf(20, .bold).monospacedDigit().lineLimit(1).minimumScaleFactor(0.55)
                    .frame(maxWidth: 56).widgetAccentable()
            }
        }
        .accessibilityElement(children: .ignore)
    }
}

private struct LockRound {
    let title: String
    let paused: Bool
    let end: Int64
    let part: CGFloat
    private let seconds: Int64

    init?(_ day: Day) {
        guard let focus = day.j.obj("focus") else { return nil }
        let state = focus.str("state"), mode = focus.str("mode")
        let brk = mode == "break", paused = state == "paused"
        let end = focus.ms(brk ? "breakEndsAt" : "endsAt"), seconds = focus.ms("left")
        let left = paused ? Double(seconds) : (Double(end) - Double(day.now)) / 1000
        guard (state == "running" || paused), left > 0 else { return nil }

        let segment = focus.arr("segments").first { $0.str("state") == "now" && $0.str("kind") == mode }
        let roundMin = focus["roundMin"] == nil ? 25 : max(1, focus.int("roundMin"))
        let segmentMin = segment?.int("min") ?? 0
        let duration = segmentMin > 0 ? segmentMin : (brk ? 5 : roundMin)
        let round = focus.int("round"), rounds = focus.int("rounds")

        self.paused = paused
        self.end = end
        self.seconds = seconds
        part = CGFloat(max(0, 1 - left / (Double(duration) * 60)))
        if brk { title = "Break" }
        else if paused { title = "Paused" }
        else if round > 0, rounds > 1 { title = "Focus \(round) of \(rounds)" }
        else { title = "Focus" }
    }

    var time: String {
        let s = String(format: "%02d", Int(seconds % 60))
        if seconds < 3600 { return "\(seconds / 60):\(s)" }
        let m = String(format: "%02d", Int(seconds / 60 % 60))
        return "\(seconds / 3600):\(m):\(s)"
    }
}

private struct LockDayStrip: View {
    let day: Day

    var body: some View {
        let blocks = day.blocks.filter { $0.ms("start") > 0 && $0.ms("end") > $0.ms("start") }
        let zero = day.midnight(day.now)
        let minute: (Int64) -> Double = { min(1440, max(0, (Double($0) - Double(zero)) / 60_000)) }
        let first = blocks.map { minute($0.ms("start")) }.min() ?? 420
        let last = blocks.map { minute($0.ms("end")) }.max() ?? 1380
        let from = min(420, floor(first / 60) * 60), to = max(1380, ceil(last / 60) * 60)
        let part: (Double) -> CGFloat = { CGFloat(($0 - from) / (to - from)) }

        VStack(spacing: 5) {
            track(blocks, now: part(minute(day.now)), part: { (time: Int64) in part(minute(time)) })
            hours(part)
        }
        .accessibilityHidden(true)
    }

    private func track(_ blocks: [JSON], now: CGFloat, part: @escaping (Int64) -> CGFloat) -> some View {
        GeometryReader { g in
            let width = g.size.width
            RoundedRectangle(cornerRadius: 5).fill(Color.primary.opacity(0.2))
            ForEach(Array(blocks.enumerated()), id: \.offset) { _, block in
                let a = width * part(block.ms("start")), z = width * part(block.ms("end"))
                if z > a {
                    RoundedRectangle(cornerRadius: 4).fill(Color.primary.opacity(0.65))
                        .frame(width: min(width - a, max(3, z - a - 1))).offset(x: a)
                }
            }
            if now >= 0, now <= 1, width >= 2 {
                Capsule().fill(Color.primary).frame(width: 2, height: 20)
                    .offset(x: min(width - 2, max(0, width * now - 1)), y: -4).widgetAccentable()
            }
        }
        .frame(height: 12)
    }

    private func hours(_ part: @escaping (Double) -> CGFloat) -> some View {
        GeometryReader { g in
            ForEach([8, 12, 16, 20], id: \.self) { h in
                Text(day.h24 ? "\(h)" : "\((h + 11) % 12 + 1)").quiet(11).monospacedDigit().fixedSize()
                    .position(x: g.size.width * part(Double(h) * 60), y: 6)
            }
        }
        .frame(height: 13)
    }
}
