import SwiftUI
import WidgetKit

// The calendar's widgets: up next, now, agenda, week, countdown.

/// The date as Calendar's own small widget heads itself.
struct BigDate: View {
    let day: Day
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(day.fmt("EEEE", day.now).uppercased()).sf(12, .semibold).foregroundStyle(.red).lineLimit(1).minimumScaleFactor(0.8).widgetAccentable()
            Text(day.fmt("d", day.now)).sf(34).frame(height: 36)
        }
    }
}

/// "nowcard": the block on now, else the next, counting down.
struct NowCardFace: View {
    let day: Day
    let family: WidgetFamily

    var body: some View {
        if let b = day.current {
            let on = day.running != nil
            let after = day.after(family == .systemLarge ? 3 : 2)
            Group {
                switch family {
                case .systemSmall:
                    VStack(alignment: .leading, spacing: 0) {
                        Cap(icon: "clock", text: on ? "Now" : "Up Next", day: day)
                        EventBox(block: b, sub: times(b), filled: false).padding(.top, 8)
                        Spacer(minLength: 4)
                        clock(b, on)
                    }
                case .systemMedium:
                    HStack(spacing: 16) {
                        VStack(alignment: .leading, spacing: 0) {
                            Cap(icon: "clock", text: on ? "Now" : "Up Next", day: day)
                            Text(b.str("title")).sf(17, .semibold).lineLimit(2).padding(.top, 7)
                            Spacer(minLength: 4)
                            clock(b, on)
                        }
                        .frame(width: 132, alignment: .leading)
                        VStack(spacing: 6) { events([b] + after) }.frame(maxHeight: .infinity)
                    }
                default:
                    VStack(alignment: .leading, spacing: 0) {
                        HStack(alignment: .top) {
                            VStack(alignment: .leading, spacing: 1) {
                                Text(on ? "Now" : "Up Next").sf(13, .semibold).foregroundStyle(Color.brand).widgetAccentable()
                                Text(b.str("title")).sf(20, .bold).lineLimit(1)
                            }
                            Spacer(minLength: 8)
                            Stale(day: day).padding(.top, 8)
                            AddButton()
                        }
                        HStack(alignment: .firstTextBaseline) {
                            Countdown(to: b.ms(on ? "end" : "start"), now: day.now).sf(28, .bold)
                            Spacer(minLength: 0)
                            Text(day.range(b.ms("start"), b.ms("end"))).quiet().monospacedDigit().fixedSize()
                        }
                        .padding(.top, 6)
                        Color.rule.frame(height: 0.5).padding(.vertical, 9)
                        VStack(spacing: 6) { events(Array(after.prefix(day.top3.isEmpty ? 3 : 2))) }
                        if !day.top3.isEmpty {
                            Text("Top 3").sf(12, .semibold).foregroundStyle(.secondary).padding(.top, 12)
                            Rows(items: day.top3, height: 38) { TaskRow(item: $0, goal: $0.str("id") == day.goal?.str("id"), meta: day.meta($0)) }
                        }
                        Spacer(minLength: 0)
                    }
                }
            }
            .card().widgetURL(.kf(day.open(block: b)))
        } else {
            Free(day: day)
        }
    }

    private func times(_ b: JSON) -> Text { Text(day.hmc(b.ms("start")) + " – " + day.hmc(b.ms("end"))) }

    private func clock(_ b: JSON, _ on: Bool) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(on ? "Ends in" : "Starts in").quiet(12)
            Countdown(to: b.ms(on ? "end" : "start"), now: day.now).sf(28, .bold).minimumScaleFactor(0.7).lineLimit(1)
        }
    }

    private func events(_ list: [JSON]) -> some View {
        ForEach(Array(list.enumerated()), id: \.offset) { _, b in
            Open(day.open(block: b)) { EventBox(block: b, sub: Text(day.range(b.ms("start"), b.ms("end")))) }
        }
    }
}

/// No block on or ahead today.
struct Free: View {
    let day: Day
    var body: some View { Quiet(icon: "calendar", title: day.blocks.isEmpty ? "Nothing on the calendar" : "Nothing more today", path: "/calendar") }
}

/// "now": the block under way with its progress, Start Focus and Done.
struct NowFace: View {
    let day: Day
    var body: some View {
        if let b = day.current {
            let on = day.running != nil, a = b.ms("start"), z = b.ms("end")
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 4) {
                    Cap(icon: "clock", text: on ? "Now" : "Up Next", day: day)
                    if !day.stale {
                        Countdown(to: on ? z : a, now: day.now).quiet().multilineTextAlignment(.trailing).frame(width: 60, alignment: .trailing)
                        Text(on ? "left" : "to go").quiet().fixedSize()
                    }
                }
                Open(day.open(block: b)) {
                    HStack(spacing: 9) {
                        Capsule().fill(Color.block(b)).frame(width: 4, height: 38)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(b.str("title")).sf(17, .semibold).lineLimit(1)
                            Text(day.range(a, z)).quiet().monospacedDigit()
                        }
                        Spacer(minLength: 0)
                    }
                }
                .padding(.top, 8)
                Bar(part: on ? Double(day.now - a) / Double(max(1, z - a)) : 0).padding(.top, 9)
                Spacer(minLength: 4)
                HStack(spacing: 8) {
                    Open("/focus?kfAction=focus-start") { Pill(text: "Start Focus", icon: "play.fill", main: true, wide: true) }
                    if on, !b.str("taskId").isEmpty {
                        Button(intent: TickIntent("task", b.str("taskId"))) { Pill(text: "Done", wide: true) }.buttonStyle(.plain)
                    }
                }
            }
            .card().widgetURL(.kf(day.open(block: b)))
        } else {
            Free(day: day)
        }
    }
}

struct NextFace: View {
    let day: Day
    var body: some View {
        let b = day.upcoming.first
        VStack(alignment: .leading, spacing: 0) {
            BigDate(day: day)
            Spacer(minLength: 4)
            if day.stale { Stale(day: day).padding(.bottom, 4) } else { Text(b == nil ? "" : "Next").quiet(12).padding(.bottom, 4) }
            if let b {
                EventBox(block: b, sub: Text(day.hmc(b.ms("start")) + " – " + day.hmc(b.ms("end"))), filled: false)
            } else {
                Text(day.blocks.isEmpty ? "Nothing on the calendar" : "Nothing more today").sf(13).foregroundStyle(.secondary).lineLimit(2)
            }
        }
        .card().widgetURL(.kf(b.map { day.open(block: $0) } ?? "/calendar"))
    }
}

struct AgendaFace: View {
    let day: Day
    let large: Bool

    var body: some View {
        let ahead = day.blocks.filter { $0.ms("end") > day.now }
        Group {
            if large {
                VStack(spacing: 0) {
                    HStack(spacing: 0) { ForEach(day.week, id: \.self) { WeekDay(day: day, at: $0, size: 28) } }
                    Color.rule.frame(height: 0.5).padding(.horizontal, -16).padding(.top, 7)
                    Column(day: day, hour: 35, span: 8).padding(.bottom, -16).overlay(alignment: .bottomTrailing) { Stale(day: day) }
                }
            } else {
                HStack(spacing: 12) {
                    VStack(alignment: .leading, spacing: 0) {
                        BigDate(day: day)
                        Spacer(minLength: 0)
                        if day.stale { Stale(day: day) } else {
                            Text(ahead.isEmpty ? "Nothing more" : "\(ahead.count) left").quiet(12)
                            Text(free(ahead)).quiet(12)
                        }
                    }
                    .frame(width: 82, alignment: .leading)
                    Column(day: day, hour: 29, span: 5).padding(.vertical, -16)
                }
            }
        }
        .card().widgetURL(.kf("/calendar"))
    }

    /// "2 hr free": what is left until 9 PM with nothing on it.
    private func free(_ ahead: [JSON]) -> String {
        let zero = day.midnight(day.now)
        var at = day.minutes(day.now), open = 0
        for b in ahead.sorted(by: { $0.ms("start") < $1.ms("start") }) {
            let s = min(1260, Int((b.ms("start") - zero) / 60_000)), e = Int((b.ms("end") - zero) / 60_000)
            open += max(0, s - at)
            at = max(at, e)
        }
        open += max(0, 1260 - at)
        return open >= 60 ? "\(open / 60) hr free" : ""
    }
}

/// A weekday letter over its number, today's in a red disc.
struct WeekDay: View {
    let day: Day
    let at: Int64
    let size: CGFloat
    var body: some View {
        let today = day.day(at) == day.day(day.now)
        Open("/calendar?date=" + day.day(at)) {
            VStack(spacing: 3) {
                Text(day.fmt("EEEEE", at)).sf(11, .semibold).foregroundStyle(.secondary)
                DayNumber(text: day.fmt("d", at), today: today, size: size)
            }
            .frame(maxWidth: .infinity).contentShape(Rectangle())
        }
    }
}

struct DayNumber: View {
    let text: String
    let today: Bool
    let size: CGFloat
    @Environment(\.widgetRenderingMode) private var mode
    var body: some View {
        Text(text).sf(size > 30 ? 17 : 15, today ? .semibold : .regular).foregroundStyle(today && mode == .fullColor ? .white : .primary)
            .frame(width: size, height: size).background { if today { Pane(shape: Circle(), fill: .red) } }
    }
}

/// Hour lines, blocks placed by their times (side by side where they overlap), the now line; clipped to the room.
struct Column: View {
    let day: Day
    let hour: CGFloat
    /// Hours that fit: late in the day the column stops at midnight instead of running past it.
    let span: Int
    private let gutter: CGFloat = 38

    var body: some View {
        let from = max(0, min((24 - span) * 60, (day.minutes(day.now) - 20) / 60 * 60))
        let zero = day.midnight(day.now)
        let y: (Int64) -> CGFloat = { t in
            let minute = CGFloat(t - zero) / 60_000
            return (minute - CGFloat(from)) * hour / 60 + 8
        }
        Color.clear.overlay(alignment: .topLeading) {
            GeometryReader { g in
                let room = g.size.width - gutter
                ForEach((from / 60)...24, id: \.self) { h in
                    HStack(spacing: 4) {
                        Text(h < 24 ? day.hourLabel(day.today(at: h)) : "").sf(11).foregroundStyle(.secondary).fixedSize().frame(width: gutter - 4, alignment: .leading)
                        Color.rule.frame(height: 0.5)
                    }
                    .frame(height: 14).offset(y: CGFloat(h * 60 - from) * hour / 60 + 1)
                }
                ForEach(Array(Self.lanes(day.blocks).enumerated()), id: \.offset) { _, p in
                    let top = max(-20, y(p.block.ms("start"))), end = min(y(day.midnight(day.now, plus: 1)), y(p.block.ms("end")))
                    let wide = room / CGFloat(p.of)
                    if end > max(top, 0) {
                        block(p, height: max(17, end - top - 2)).frame(width: wide - 2)
                            .offset(x: gutter + wide * CGFloat(p.lane), y: top + 1)
                    }
                }
                HStack(spacing: 0) {
                    Circle().fill(.red).frame(width: 7, height: 7)
                    Color.red.frame(height: 1.5)
                }
                .widgetAccentable().frame(height: 7).padding(.leading, gutter - 4).offset(y: y(day.now) - 3.5)
            }
        }
        .clipped()
    }

    struct Placed {
        let block: JSON
        var lane: Int
        var of: Int
    }

    /// Overlapping blocks share the width: each takes the first free lane of its run.
    static func lanes(_ blocks: [JSON]) -> [Placed] {
        var out: [Placed] = [], ends: [Int64] = [], run = 0
        for b in blocks.sorted(by: { $0.ms("start") < $1.ms("start") }) {
            if let last = ends.max(), last <= b.ms("start") {
                for i in run..<out.count { out[i].of = ends.count }
                run = out.count
                ends = []
            }
            let lane = ends.firstIndex { $0 <= b.ms("start") } ?? ends.count
            if lane == ends.count { ends.append(b.ms("end")) } else { ends[lane] = b.ms("end") }
            out.append(Placed(block: b, lane: lane, of: 1))
        }
        for i in run..<out.count { out[i].of = max(1, ends.count) }
        return out
    }

    private func block(_ p: Placed, height: CGFloat) -> some View {
        let b = p.block, a = b.ms("start"), z = b.ms("end")
        let times = p.of > 1 ? day.hmc(a) + " – " + day.hmc(z) : day.range(a, z) // side by side there's no room for AM
        return Open(day.open(block: b)) { ColumnBlock(block: b, sub: height > 32 ? times : "", height: height) }
            .opacity(b.ms("end") <= day.now ? 0.55 : 1)
    }
}

struct ColumnBlock: View {
    let block: JSON
    let sub: String
    let height: CGFloat
    @Environment(\.widgetRenderingMode) private var mode
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        let color = Color.block(block)
        HStack(alignment: .top, spacing: 5) {
            Capsule().fill(color).frame(width: 3)
            VStack(alignment: .leading, spacing: 0) {
                Text(block.str("title")).sf(12, .semibold).strikethrough(block.bool("done")).lineLimit(1)
                if !sub.isEmpty { Text(sub).quiet(11).monospacedDigit() }
            }
            Spacer(minLength: 0)
        }
        .padding(height < 22 ? 1 : 3).frame(height: height, alignment: .top)
        .background { RoundedRectangle(cornerRadius: 6).fill(mode == .fullColor ? color.opacity(scheme == .dark ? 0.32 : 0.2) : Color.white.opacity(0.14)) }
        .clipShape(RoundedRectangle(cornerRadius: 6))
    }
}

struct WeekFace: View {
    let day: Day
    var body: some View {
        let counts = Dictionary(day.j.arr("week").map { ($0.str("day"), $0.int("n")) }, uniquingKeysWith: { a, _ in a })
        let next = day.upcoming.first
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text(day.fmt("MMMM", day.now)).sf(13, .semibold).foregroundStyle(.red).widgetAccentable()
                Spacer(minLength: 0)
                if day.stale { Stale(day: day) } else { Text("This week").quiet() }
            }
            Spacer(minLength: 0)
            HStack(spacing: 0) {
                ForEach(day.week, id: \.self) { t in
                    VStack(spacing: 4) {
                        WeekDay(day: day, at: t, size: 36)
                        HStack(spacing: 3) {
                            ForEach(0..<min(3, counts[day.day(t)] ?? 0), id: \.self) { _ in Circle().fill(Color.brand).frame(width: 5, height: 5) }
                        }
                        .frame(height: 5).widgetAccentable()
                    }
                }
            }
            Spacer(minLength: 0)
            Text(next.map { "Next: \($0.str("title")) at \(day.hm($0.ms("start")))" } ?? "Nothing more today").quiet()
        }
        .card().widgetURL(.kf("/calendar"))
    }
}

struct CountdownFace: View {
    let day: Day
    var body: some View {
        if let c = day.j.obj("countdown") {
            let days = max(0, day.daysUntil(c.ms("at")))
            VStack(alignment: .leading, spacing: 0) {
                Text("Countdown").sf(13, .semibold).foregroundStyle(Color.brand).widgetAccentable()
                Spacer(minLength: 0)
                Text(days == 0 ? "Today" : "\(days)").sf(days == 0 ? 34 : 52, .bold).monospacedDigit().lineLimit(1).minimumScaleFactor(0.6)
                if days > 0 { Text(days == 1 ? "day" : "days").quiet() }
                Spacer(minLength: 0)
                Text(c.str("title")).sf(15, .semibold).lineLimit(1)
                Text(day.fmt("EEE, MMM d", c.ms("at"))).quiet(12)
            }
            .card().widgetURL(.kf(c.str("route").isEmpty ? "/calendar" : c.str("route")))
        } else {
            Quiet(icon: "calendar.badge.clock", title: "Nothing ahead", path: "/calendar")
        }
    }
}
