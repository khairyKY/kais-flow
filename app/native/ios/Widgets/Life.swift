import Foundation
import SwiftUI
import WidgetKit

struct CaptureFace: View {
    let family: WidgetFamily
    private let path = "/today?kfAction=capture"

    var body: some View {
        Group {
            if family == .systemSmall {
                CaptureShortcut(path: path, icon: "plus", title: "New Task", sub: "Type or talk")
            } else {
                tiles
            }
        }
        .card().widgetURL(.kf(path))
    }

    private var tiles: some View {
        VStack(alignment: .leading, spacing: 9) {
            Text("Capture").sf(13, .semibold).foregroundStyle(Color.brand).widgetAccentable()
            HStack(spacing: 10) {
                Open(path) { CaptureTile(icon: "plus", text: "Type", main: true) }
                Open("/today?kfAction=voice") { CaptureTile(icon: "mic.fill", text: "Talk") }
                Open("/today?kfAction=paper") { CaptureTile(icon: "pencil", text: "Paper") }
            }
        }
    }
}

private struct CaptureTile: View {
    let icon: String
    let text: String
    var main = false
    @Environment(\.widgetRenderingMode) private var mode

    var body: some View {
        let filled = main && mode == .fullColor
        VStack(alignment: .leading, spacing: 0) {
            Image(systemName: icon).sf(24, .semibold).foregroundStyle(filled ? Color.onBrand : .brand)
                .accessibilityHidden(true)
            Spacer(minLength: 4)
            Text(text).sf(15, .semibold).foregroundStyle(filled ? Color.onBrand : .primary)
                .lineLimit(1).minimumScaleFactor(0.8)
        }
        .padding(12)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .background(Pane(shape: RoundedRectangle(cornerRadius: 16), fill: main ? .brand : .pane))
        .contentShape(RoundedRectangle(cornerRadius: 16))
        .widgetAccentable()
    }
}

private struct CaptureShortcut: View {
    let path: String
    let icon: String
    let title: String
    let sub: String

    var body: some View {
        Open(path) {
            VStack(alignment: .leading, spacing: 0) {
                Badge(icon: icon, size: 44)
                Spacer(minLength: 4)
                Text(title).sf(17, .semibold).lineLimit(1).minimumScaleFactor(0.8)
                Text(sub).quiet()
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
            .contentShape(Rectangle())
        }
    }
}

struct PaperFace: View {
    private let path = "/today?kfAction=paper"

    var body: some View {
        CaptureShortcut(path: path, icon: "pencil", title: "Paper Page", sub: "Write by hand")
            .card().widgetURL(.kf(path))
    }
}

struct AskFace: View {
    private let path = "/today?kfAction=ask"

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Cap(icon: "sparkle", text: "Ask")
            field.padding(.top, 10)
            Spacer(minLength: 4)
            HStack(spacing: 8) {
                chip("What should I drop?")
                chip("What’s next?")
            }
        }
        .card().widgetURL(.kf(path))
    }

    private var field: some View {
        Open(path) {
            HStack(spacing: 8) {
                Text("Ask about your day").quiet(16).minimumScaleFactor(0.8)
                Spacer(minLength: 0)
                Badge(icon: "mic.fill")
            }
            .padding(.leading, 15).padding(.trailing, 6).frame(height: 44)
            .background(Pane(shape: Capsule(), fill: .pane))
            .contentShape(Capsule())
        }
    }

    private func chip(_ text: String) -> some View {
        let unreserved = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")
        let route = text.addingPercentEncoding(withAllowedCharacters: unreserved).map { path + "&kfText=" + $0 } ?? path
        return Open(route) { Pill(text: text, wide: true) }
    }
}

struct FocusFace: View {
    let day: Day

    var body: some View {
        let focus = day.j.obj("focus") ?? [:]
        ViewThatFits(in: .vertical) {
            controls(focus, size: 94)
            controls(focus, size: 88)
        }
        .card().widgetURL(.kf("/focus"))
    }

    private func controls(_ focus: JSON, size: CGFloat) -> some View {
        let state = focus.str("state")
        let rest = focus.str("mode") == "break"
        let end = focus.ms(rest ? "breakEndsAt" : "endsAt")
        let running = state == "running" && end > day.now
        let paused = state == "paused" && focus.ms("left") > 0
        let active = running || paused
        let roundMin = (focus["roundMin"] as? NSNumber).map { max(1, $0.intValue) } ?? 25
        let breakMin = focus.arr("segments").first { (segment: JSON) in segment.str("state") == "now" }?.int("min") ?? 0
        let minutes = rest ? (breakMin > 0 ? breakMin : 5) : roundMin
        let left = paused ? Double(focus.ms("left")) : (Double(end) - Double(day.now)) / 1000
        let part = active ? 1 - left / (Double(minutes) * 60) : 0
        let taskId = focus.str("taskId")

        return VStack(spacing: 0) {
            Ring(part: part, size: size, width: 8) {
                clock(active: active, running: running, end: end, left: focus.ms("left"), roundMin: roundMin)
                    .sf(20, .bold).monospacedDigit().lineLimit(1).minimumScaleFactor(0.65)
                Text(active ? label(focus, rest: rest, paused: paused) : "min").quiet(11).minimumScaleFactor(0.8)
            }
            Spacer(minLength: 4)
            if active {
                HStack(spacing: 8) {
                    Button(intent: TickIntent("focus-stop", "round")) { Pill(text: "Stop", wide: true) }.buttonStyle(.plain)
                    if !rest {
                        Button(intent: TickIntent(taskId.isEmpty ? "focus-stop" : "focus-done", taskId.isEmpty ? "round" : taskId)) {
                            Pill(text: "Done", main: true, wide: true)
                        }
                        .buttonStyle(.plain)
                    }
                }
            } else {
                Open("/focus?kfAction=focus-start") { Pill(text: "Start", main: true, wide: true) }
            }
        }
    }

    @ViewBuilder private func clock(active: Bool, running: Bool, end: Int64, left: Int64, roundMin: Int) -> some View {
        if running {
            Countdown(to: end, now: day.now)
        } else if active {
            let seconds = String(left % 60)
            Text("\(left / 60):\(seconds.count == 1 ? "0" : "")\(seconds)")
        } else {
            Text("\(roundMin)")
        }
    }

    private func label(_ focus: JSON, rest: Bool, paused: Bool) -> String {
        if paused { return "Paused" }
        if rest { return "Break" }
        let round = focus.int("round"), rounds = focus.int("rounds")
        return round > 0 && rounds > 0 ? "\(round) of \(rounds)" : "Focus"
    }
}

struct RoutinesFace: View {
    let day: Day
    let family: WidgetFamily
    private var wide: Bool { family != .systemSmall }

    var body: some View {
        let list = day.j.arr("routines").filter { (routine: JSON) in !routine.str("title").isEmpty }
        if list.isEmpty {
            Quiet(icon: "repeat", title: "No routines today", path: "/routines")
        } else {
            let complete = list.filter { (routine: JSON) in done(routine) }
            let open = list.filter { (routine: JSON) in !done(routine) }
            let shown = Array((open + complete).prefix(3))
            ViewThatFits(in: .vertical) {
                content(shown, done: complete.count, total: list.count, rowHeight: wide ? 37 : 32)
                content(shown, done: complete.count, total: list.count, rowHeight: wide ? 32 : 28)
            }
            .card().widgetURL(.kf("/routines"))
        }
    }

    private func content(_ items: [JSON], done: Int, total: Int, rowHeight: CGFloat) -> some View {
        VStack(spacing: wide ? 4 : 8) {
            header(done, total)
            Rows(items: items, height: rowHeight) { (routine: JSON) in row(routine) }
        }
    }

    @ViewBuilder private func header(_ done: Int, _ total: Int) -> some View {
        if wide {
            HStack(spacing: 6) {
                Text("Routines").sf(15, .semibold).foregroundStyle(Color.brand).lineLimit(1).widgetAccentable()
                Spacer(minLength: 4)
                Stale(day: day)
                Text("\(done) of \(total) today").quiet().monospacedDigit().minimumScaleFactor(0.75)
            }
            .frame(height: 22)
        } else {
            Count(text: "Routines", number: "\(done)/\(total)").lineLimit(1).minimumScaleFactor(0.65)
        }
    }

    private func done(_ routine: JSON) -> Bool { !day.newDay && routine.bool("done") }

    private func row(_ routine: JSON) -> some View {
        HStack(spacing: 9) {
            Tick(done: done(routine), type: "routine", id: routine.str("id"))
            Text(routine.str("title")).sf(15).foregroundStyle(done(routine) ? Color.faint : .primary).lineLimit(1)
                .frame(maxWidth: .infinity, alignment: .leading)
            if wide { week(routine) }
        }
    }

    private func week(_ routine: JSON) -> some View {
        let days = routine["week"] as? [Int] ?? []
        let at = day.j.ms("at")
        let shift = day.newDay ? (at > 0 ? min(7, max(1, -day.daysUntil(at))) : 1) : 0
        return HStack(spacing: 3) {
            ForEach(0..<7, id: \.self) { (index: Int) in
                let slot = index + shift
                let filled = slot < 7 && slot < days.count && days[slot] == 2
                RoundedRectangle(cornerRadius: 4).fill(filled ? Color.brand : .pane).frame(width: 14, height: 14)
                    .widgetAccentable(filled)
            }
        }
        .accessibilityHidden(true)
    }
}

struct StreakFace: View {
    let day: Day

    var body: some View {
        if let streak = day.j.obj("streak"), !streak.str("title").isEmpty, streak.int("days") > 0 {
            VStack(alignment: .leading, spacing: 0) {
                Cap(icon: "flame.fill", text: streak.str("title"), color: .orange, day: day)
                Spacer(minLength: 4)
                HStack(alignment: .bottom, spacing: 2) {
                    score(streak)
                    Spacer(minLength: 0)
                    Art("vine_flowering", 104)
                }
            }
            .card().widgetURL(.kf("/routines"))
        } else {
            Quiet(icon: "flame", title: "No streak yet", path: "/routines")
        }
    }

    private func score(_ streak: JSON) -> some View {
        let days = streak.int("days"), goal = streak.int("goal")
        return VStack(alignment: .leading, spacing: 0) {
            Text("\(days)").sf(44, .bold).monospacedDigit().lineLimit(1).minimumScaleFactor(0.55)
            Text(days == 1 ? "day" : "days").sf(15, .semibold).lineLimit(1)
            if goal > 0 { Text("Goal \(goal)").quiet(12).minimumScaleFactor(0.75) }
        }
    }
}

struct InboxFace: View {
    let day: Day

    var body: some View {
        let count = day.j.int("inbox")
        if count > 0 {
            VStack(alignment: .leading, spacing: 0) {
                HStack {
                    Badge(icon: "tray")
                    Spacer(minLength: 4)
                    Text("\(count)").sf(34, .bold).monospacedDigit().lineLimit(1).minimumScaleFactor(0.6)
                }
                Spacer(minLength: 4)
                Text("Inbox").sf(17, .semibold).lineLimit(1)
                Text("to sort").quiet().padding(.bottom, 9)
                Open("/inbox") { Pill(text: "Sort", wide: true) }
            }
            .card().widgetURL(.kf("/inbox"))
        } else {
            Quiet(icon: "tray", title: "All sorted", path: "/inbox")
        }
    }
}

struct OverdueFace: View {
    let day: Day

    var body: some View {
        if day.overdue > 0 {
            let titles = day.j.obj("overdue")?["titles"] as? [String] ?? []
            VStack(alignment: .leading, spacing: 0) {
                header
                rows(titles)
                Spacer(minLength: 4)
                Open("/today?kfAction=replan") { Pill(text: "Replan All", main: true, wide: true) }
            }
            .card().widgetURL(.kf("/today"))
        } else {
            Quiet(icon: "checkmark.circle", title: "Nothing overdue")
        }
    }

    private var header: some View {
        HStack(spacing: 4) {
            Text("Overdue").sf(15, .semibold).lineLimit(1)
            Spacer(minLength: 4)
            Text("\(day.overdue)").sf(28, .bold).monospacedDigit().lineLimit(1).minimumScaleFactor(0.6)
        }
        .foregroundStyle(.red).widgetAccentable().frame(height: 28)
    }

    private func rows(_ titles: [String]) -> some View {
        let items = titles.filter { (title: String) in !title.isEmpty }.prefix(2).map { (title: String) -> JSON in ["title": title] }
        return Rows(items: items, height: 28, inset: 0) { (item: JSON) in
            Text(item.str("title")).sf(15).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.top, items.isEmpty ? 0 : 3)
    }
}

struct SlippingFace: View {
    let day: Day

    var body: some View {
        let items = Array(day.j.arr("slipping").filter { (item: JSON) in !item.str("title").isEmpty }.prefix(3))
        if let least = items.map({ (item: JSON) in item.int("days") }).min() {
            VStack(alignment: .leading, spacing: 0) {
                Cap(icon: "chart.line.downtrend.xyaxis", text: "Slipping", day: day)
                rows(items).padding(.top, 6)
                Spacer(minLength: 4)
                Text("Quiet \(least)+ days").quiet(12)
            }
            .card().widgetURL(.kf("/today"))
        } else {
            Quiet(icon: "chart.line.downtrend.xyaxis", title: "Nothing slipping")
        }
    }

    private func rows(_ items: [JSON]) -> some View {
        ForEach(items.indices, id: \.self) { (index: Int) in
            let item = items[index]
            HStack(spacing: 6) {
                Text(item.str("title")).sf(15).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
                Text("\(item.int("days"))d").quiet().monospacedDigit().minimumScaleFactor(0.75)
            }
            .frame(height: 30)
        }
    }
}

struct RitualFace: View {
    let day: Day

    var body: some View {
        let phase = day.newDay ? "" : day.j.obj("ritual")?.str("phase") ?? ""
        let closed = phase == "closed"
        let evening = closed || phase == "shutdown" || day.minutes(day.now) >= 17 * 60
        let path = closed ? "/today" : evening ? "/today?kfAction=shutdown" : "/today?kfAction=plan"

        VStack(alignment: .leading, spacing: 0) {
            Cap(icon: evening ? "moon.fill" : "sun.max.fill", text: evening ? "Evening" : "Morning",
                right: duration(evening: evening, closed: closed), color: evening ? .brand : .orange, day: day)
            Text(closed ? "Day closed" : evening ? "Shut Down the Day" : "Plan My Day")
                .sf(20, .bold).lineLimit(1).minimumScaleFactor(0.8).padding(.top, 8)
            Text(closed ? "See you in the morning" : detail(evening)).quiet()
            Spacer(minLength: 4)
            if !closed { steps(evening, path: path) }
        }
        .card().widgetURL(.kf(path))
    }

    private func duration(evening: Bool, closed: Bool) -> String {
        if closed { return "" }
        if !evening { return "About 5 min" }
        return day.progress.isEmpty ? "About 3 min" : day.progress + " · About 3 min"
    }

    private func detail(_ evening: Bool) -> String {
        if !evening { return "\(day.overdue) overdue, \(day.j.int("inbox")) in Inbox" }
        let left = max(0, day.total - day.done)
        return left > 0 ? "\(left) to carry over" : "Nothing to carry over"
    }

    private func steps(_ evening: Bool, path: String) -> some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 5) {
                HStack(spacing: 4) {
                    ForEach(0..<4, id: \.self) { (_: Int) in Bar(part: 0) }
                }
                .accessibilityHidden(true)
                Text(evening ? "Sweep, One line, Tomorrow’s 3, Close" : "Carry-over, Inbox, Top 3, Times")
                    .quiet(12).minimumScaleFactor(0.75)
            }
            Open(path) { Pill(text: evening ? "Close" : "Plan", main: true) }
        }
    }
}

struct JournalFace: View {
    let day: Day
    private let path = "/journal?kfAction=journal"

    var body: some View {
        let line = day.newDay ? "" : day.j.obj("journal")?.str("line") ?? ""
        let empty = line.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        VStack(alignment: .leading, spacing: 0) {
            Cap(icon: "book.closed", text: "One Line", day: day)
            if empty {
                Text("How was today?").sf(20, .bold).lineLimit(1).minimumScaleFactor(0.8).padding(.top, 9)
                Text("One line is enough.").quiet(15)
            } else {
                Text(line).sf(17, .medium).lineLimit(3).padding(.top, 9)
            }
            Spacer(minLength: 4)
            HStack(spacing: 8) {
                Open(path) { Pill(text: empty ? "Write" : "Edit", icon: "pencil", main: true, wide: true) }
                Open("/journal?kfAction=journal-voice") { Pill(text: "Say It", icon: "mic.fill", wide: true) }
            }
        }
        .card().widgetURL(.kf(path))
    }
}

struct MemoryFace: View {
    let day: Day

    var body: some View {
        if let memory = day.j.obj("memory"), !memory.str("text").isEmpty {
            let path = memory.str("route")
            VStack(alignment: .leading, spacing: 0) {
                Cap(icon: "book.closed", text: "A While Ago", right: memory.str("when"), day: day)
                Text("“\(memory.str("text"))”").sf(17, .medium).lineLimit(3).padding(.top, 10)
                Spacer(minLength: 4)
                Text(memory.str("source")).quiet()
            }
            .card().widgetURL(.kf(path.isEmpty ? "/today" : path))
        } else {
            Quiet(icon: "clock.arrow.circlepath", title: "Nothing from the past today")
        }
    }
}

struct PressedFace: View {
    let day: Day

    var body: some View {
        if let specimen = day.j.obj("specimen"), !specimen.str("title").isEmpty {
            let art = specimen.str("art"), date = specimen.str("date")
            VStack(alignment: .leading, spacing: 0) {
                ViewThatFits(in: .vertical) {
                    Art(art.isEmpty ? "wisteria_p80" : art, 106)
                    Art(art.isEmpty ? "wisteria_p80" : art, 90)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                Text(specimen.str("title")).sf(15, .semibold).lineLimit(1).minimumScaleFactor(0.8).frame(height: 18)
                if !date.isEmpty { Text("Pressed \(date)").quiet(12).frame(height: 14) }
            }
            .card().widgetURL(.kf("/herbarium"))
        } else {
            Quiet(icon: "leaf", title: "Nothing pressed yet", path: "/herbarium")
        }
    }
}

struct SeasonFace: View {
    let day: Day

    var body: some View {
        let season = day.j.obj("season") ?? [:]
        let name = season.str("name"), weather = season.str("weather"), art = season.str("art")
        let date = day.fmt("EEEE, MMM d", day.now)
        VStack(alignment: .leading, spacing: 0) {
            if !art.isEmpty { Art(art, 84).frame(maxWidth: .infinity, alignment: .trailing) }
            Spacer(minLength: 4)
            Text(name.isEmpty ? date : name).sf(20, .bold).lineLimit(1).minimumScaleFactor(0.7)
            if !name.isEmpty { Text(weather.isEmpty ? date : weather).quiet().minimumScaleFactor(0.8) }
        }
        .card().widgetURL(.kf("/today"))
    }
}

struct PartnerFace: View {
    let day: Day

    var body: some View {
        if let partner = day.j.obj("partner"), !partner.isEmpty {
            let name = partner.str("name")
            let title = name.isEmpty ? "Partner’s Day" : "\(name)’s Day"
            Group {
                if partner.bool("paused") {
                    paused(partner, name: name, title: title)
                } else {
                    schedule(partner, name: name, title: title)
                }
            }
            .card().widgetURL(.kf("/today"))
        } else {
            Quiet(icon: "person.2.fill", title: "Share your day with someone", button: "Open Sharing", path: "/settings/sharing")
        }
    }

    private func paused(_ partner: JSON, name: String, title: String) -> some View {
        let until = partner.ms("pausedUntil")
        return VStack(alignment: .leading, spacing: 0) {
            Cap(icon: "person.2.fill", text: title, day: day)
            VStack(spacing: 4) {
                Image(systemName: "pause.circle").sf(24).foregroundStyle(.secondary)
                Text(name.isEmpty ? "Sharing is paused" : "\(name) paused sharing")
                    .sf(15, .semibold).multilineTextAlignment(.center).lineLimit(2)
                if until > day.now { Text(back(until)).quiet().minimumScaleFactor(0.8) }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    private func back(_ until: Int64) -> String {
        switch day.daysUntil(until) {
        case 0: return "Back at " + day.hm(until)
        case 1: return "Back tomorrow at " + day.hm(until)
        default: return "Back \(day.fmt("EEE, MMM d", until)) at \(day.hm(until))"
        }
    }

    private func schedule(_ partner: JSON, name: String, title: String) -> some View {
        let at = partner.ms("at")
        let old = at <= 0 || day.now - at > 24 * 3_600_000
        let busy = partner.str("level") == "busy"
        let blocks = partner.arr("blocks").filter { (item: JSON) in item.ms("start") > 0 && item.ms("end") > item.ms("start") }
        let first = name.split(whereSeparator: { (letter: Character) in letter.isWhitespace }).first.map { String($0) } ?? "Partner"
        let color: JSON = ["color": Day.swatch(partner, or: "heather")]
        let outOfDate = "Out of date"
        return VStack(alignment: .leading, spacing: 0) {
            Cap(icon: "person.2.fill", text: title, right: old ? outOfDate : status(partner, busy: busy), day: day)
            PartnerStrips(day: day, partner: blocks, name: first, color: color, old: old).padding(.top, 12)
            Spacer(minLength: 4)
            if old && day.stale { Text(outOfDate).quiet(11) }
            footer(partner, blocks: blocks, old: old, busy: busy).opacity(old ? 0.55 : 1)
        }
    }

    private func status(_ partner: JSON, busy: Bool) -> String {
        if busy { return "Busy only" }
        guard let status = partner.obj("status"), status.ms("until") > day.now else { return "" }
        return status.str("words")
    }

    @ViewBuilder private func footer(_ partner: JSON, blocks: [JSON], old: Bool, busy: Bool) -> some View {
        if !old, let free = partner.obj("free"), free.ms("start") > 0, free.ms("end") > max(day.now, free.ms("start")) {
            let range = day.range(free.ms("start"), free.ms("end"))
            footerLine("Both free", range)
        } else {
            let running = blocks.filter { (item: JSON) in item.ms("start") <= day.now && item.ms("end") > day.now }
                .max { (a: JSON, b: JSON) in a.ms("start") < b.ms("start") }
            let next = blocks.filter { (item: JSON) in item.ms("start") > day.now }
                .min { (a: JSON, b: JSON) in a.ms("start") < b.ms("start") }
            if let item = running ?? next {
                let title = item.str("title")
                footerLine(running == nil ? "Next" : "Now", old || busy || title.isEmpty ? "Busy" : title)
            } else {
                Text("Nothing else today").quiet()
            }
        }
    }

    private func footerLine(_ label: String, _ value: String) -> some View {
        HStack(spacing: 4) {
            Text(label).sf(13, .semibold).lineLimit(1).fixedSize()
            Text(value).quiet().minimumScaleFactor(0.8)
        }
        .accessibilityElement(children: .combine)
    }
}

private struct PartnerStrips: View {
    let day: Day
    let partner: [JSON]
    let name: String
    let color: JSON
    let old: Bool

    @Environment(\.widgetRenderingMode) private var mode
    private let gutter: CGFloat = 36
    private let height: CGFloat = 14

    var body: some View {
        let zero = day.midnight(day.now), end = day.midnight(day.now, plus: 1)
        let own = today(day.blocks, from: zero, to: end)
        let shared = today(partner, from: zero, to: end, color: Color.block(color))
        let first = min(own.map(\.start).min() ?? 420, shared.map(\.start).min() ?? 420)
        let last = max(own.map(\.end).max() ?? 1380, shared.map(\.end).max() ?? 1380)
        let from = min(420, floor(first / 60) * 60), to = max(1380, ceil(last / 60) * 60)
        let now = minute(day.now, zero: zero)

        VStack(spacing: 10) {
            lane(name, blocks: shared, window: from...to, now: now).opacity(old ? 0.55 : 1)
            lane("You", blocks: own, window: from...to, now: now)
            hours(from...to).padding(.leading, gutter)
        }
        .accessibilityHidden(true)
    }

    private struct Block {
        let start: Double
        let end: Double
        let color: Color
    }

    private func minute(_ time: Int64, zero: Int64) -> Double {
        min(1440, max(0, (Double(time) - Double(zero)) / 60_000))
    }

    private func today(_ blocks: [JSON], from: Int64, to: Int64, color: Color? = nil) -> [Block] {
        blocks.compactMap { (item: JSON) -> Block? in
            let start = item.ms("start"), end = item.ms("end")
            guard start > 0, end > start, start < to, end > from else { return nil }
            let a = minute(start, zero: from), b = minute(end, zero: from)
            guard b > a else { return nil }
            return Block(start: a, end: b, color: color ?? Color.block(item))
        }
    }

    private func lane(_ label: String, blocks: [Block], window: ClosedRange<Double>, now: Double) -> some View {
        HStack(spacing: 8) {
            Text(label).quiet(12).minimumScaleFactor(0.75).frame(width: gutter - 8, alignment: .leading)
            strip(blocks, window: window, now: now)
        }
    }

    private func strip(_ blocks: [Block], window: ClosedRange<Double>, now: Double) -> some View {
        GeometryReader { (g: GeometryProxy) in
            let width = g.size.width
            RoundedRectangle(cornerRadius: 5).fill(Color.pane)
            ForEach(blocks.indices, id: \.self) { (index: Int) in
                let block = blocks[index]
                let a = x(block.start, in: window, width: width), b = x(block.end, in: window, width: width)
                RoundedRectangle(cornerRadius: 4)
                    .fill(mode == .fullColor ? block.color : Color.faint)
                    .frame(width: max(0, min(width - a, max(3, b - a - 1))), height: height).offset(x: a)
            }
            if window.contains(now) {
                Capsule().fill(.red).frame(width: 2, height: height + 8)
                    .offset(x: max(0, min(width - 2, x(now, in: window, width: width) - 1)), y: -4)
                    .widgetAccentable()
            }
        }
        .frame(height: height)
    }

    private func hours(_ window: ClosedRange<Double>) -> some View {
        GeometryReader { (g: GeometryProxy) in
            ForEach([8, 12, 16, 20], id: \.self) { (hour: Int) in
                Text(day.h24 ? "\(hour)" : "\((hour + 11) % 12 + 1)").quiet(11).monospacedDigit()
                    .fixedSize().position(x: x(Double(hour) * 60, in: window, width: g.size.width), y: 6)
            }
        }
        .frame(height: 12)
    }

    private func x(_ minute: Double, in window: ClosedRange<Double>, width: CGFloat) -> CGFloat {
        width * CGFloat((minute - window.lowerBound) / (window.upperBound - window.lowerBound))
    }
}
