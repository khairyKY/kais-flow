import SwiftUI
import WidgetKit

// The day's own widgets: goal, checklist, Top 3, progress, day bar.

struct GoalFace: View {
    let day: Day
    let family: WidgetFamily

    var body: some View {
        if let goal = day.goal {
            let done = goal.bool("done"), when = done ? "Done" : day.times(goal)
            let title = Text(goal.str("title")).foregroundStyle(done ? Color.faint : .primary)
            VStack(alignment: .leading, spacing: 0) {
                if family == .systemSmall {
                    Cap(icon: "star.fill", text: "Goal", color: .orange, day: day)
                    title.sf(17, .semibold).lineLimit(4).padding(.top, 7)
                    Spacer(minLength: 4)
                    HStack(spacing: 8) {
                        Tick(done: done, goal: true, size: 22, type: "task", id: goal.str("id"))
                        Text(when).quiet().monospacedDigit().minimumScaleFactor(0.8)
                    }
                } else {
                    Cap(icon: "star.fill", text: "Goal of the Day", right: Day.length(goal), color: .orange, day: day)
                    HStack(spacing: 12) {
                        Tick(done: done, goal: true, size: 30, type: "task", id: goal.str("id"))
                        VStack(alignment: .leading, spacing: 3) {
                            title.sf(20, .bold).lineLimit(3)
                            if !when.isEmpty { Text(when).quiet().monospacedDigit() }
                        }
                    }
                    .frame(maxHeight: .infinity)
                }
            }
            .card().widgetURL(.kf(Day.open(task: goal.str("id"))))
        } else {
            Quiet(icon: "star", title: "No goal yet", line: family == .systemSmall ? "" : "Pick the one thing for today.", button: "Plan", path: "/today?kfAction=plan")
        }
    }
}

struct CheckFace: View {
    let day: Day
    let family: WidgetFamily

    var body: some View {
        let top = day.top3, all = top + day.tasks, left = "\(max(0, day.total - day.done))"
        if all.isEmpty {
            Quiet(icon: "checkmark.circle", title: day.newDay ? "A new day" : "Nothing for today", line: "Plan it, or add a task.", button: family == .systemSmall ? "" : "Add a Task", path: "/today?kfAction=capture")
        } else {
            Group {
                switch family {
                case .systemSmall:
                    VStack(spacing: 8) {
                        Count(text: "Today", number: left)
                        rows(open(all), 3, height: 32)
                    }
                case .systemMedium:
                    HStack(spacing: 16) {
                        VStack(alignment: .leading, spacing: 0) {
                            Badge(icon: "list.bullet")
                            Spacer(minLength: 0)
                            Stale(day: day)
                            Text(left).sf(34, .bold).monospacedDigit()
                            Text("Today").sf(15, .semibold).foregroundStyle(Color.brand).widgetAccentable()
                        }
                        .frame(width: 72, alignment: .leading)
                        rows(open(all), 4, height: 34)
                    }
                default:
                    VStack(alignment: .leading, spacing: 0) {
                        HStack(spacing: 12) {
                            Text("Today").sf(20, .bold).foregroundStyle(Color.brand).widgetAccentable()
                            Spacer(minLength: 0)
                            Stale(day: day)
                            Text(left).sf(20, .bold).monospacedDigit()
                            AddButton()
                        }
                        if !top.isEmpty {
                            section("Top 3")
                            rows(top, 3, height: 36, meta: true)
                        }
                        if !day.tasks.isEmpty {
                            section("Tasks")
                            rows(day.tasks, top.isEmpty ? 7 : 6 - top.count, height: 36, meta: true)
                        }
                        Spacer(minLength: 0)
                        HStack {
                            if day.overdue > 0 { Text("\(day.overdue) overdue").sf(13, .semibold).foregroundStyle(.red) }
                            Spacer(minLength: 0)
                            Text(day.progress).quiet()
                        }
                    }
                }
            }
            .card().widgetURL(.kf("/today"))
        }
    }

    /// Open ones first, so a short list never hides one behind a ticked one.
    private func open(_ list: [JSON]) -> [JSON] { list.filter { !$0.bool("done") } + list.filter { $0.bool("done") } }

    private func section(_ text: String) -> some View { Text(text).sf(12, .semibold).foregroundStyle(.secondary).padding(.top, 10).padding(.bottom, 2) }

    private func rows(_ items: [JSON], _ n: Int, height: CGFloat, meta: Bool = false) -> some View {
        let goal = day.goal?.str("id") ?? ""
        return Rows(items: Array(items.prefix(n)), height: height) { item in
            TaskRow(item: item, goal: !goal.isEmpty && item.str("id") == goal, star: family != .systemSmall, meta: meta ? day.meta(item) : "")
        }
        .frame(maxWidth: .infinity, maxHeight: family == .systemMedium ? .infinity : nil)
    }
}

extension Day {
    /// A task's start, else its length; nothing for a done one.
    func meta(_ item: JSON) -> String {
        if item.bool("done") || item.ms("start") <= 0 { return "" }
        return item.str("id") == goal?.str("id") || Day.length(item).isEmpty ? hm(item.ms("start")) : Day.length(item)
    }
}

struct TopFace: View {
    let day: Day
    var body: some View {
        let top = day.top3
        if top.isEmpty {
            Quiet(icon: "star", title: "No Top 3 yet", line: "Pick three things for today.", button: "Plan", path: "/today?kfAction=plan")
        } else {
            let done = top.filter { $0.bool("done") }.count
            HStack(spacing: 18) {
                Ring(part: Double(done) / Double(top.count), size: 96, width: 11) {
                    Text("\(done)/\(top.count)").sf(20, .bold).monospacedDigit()
                    if day.stale { Stale(day: day) } else { Text("Top 3").quiet(11) }
                }
                Rows(items: top, height: 42) { TaskRow(item: $0, goal: $0.str("id") == day.goal?.str("id")) }
            }
            .card(.center).widgetURL(.kf("/today"))
        }
    }
}

struct ProgressFace: View {
    let day: Day
    var body: some View {
        if day.total == 0 {
            Quiet(icon: "circle.dashed", title: "Nothing planned yet", button: "Plan", path: "/today?kfAction=plan")
        } else {
            let all = day.done >= day.total
            HStack(spacing: 18) {
                Ring(part: Double(day.done) / Double(day.total), size: 104, width: 13) {
                    Text("\(day.done)").sf(28, .bold).monospacedDigit()
                    Text("of \(day.total)").quiet(11)
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text(all ? "All done" : day.progress).sf(17, .semibold).lineLimit(1)
                    if day.stale {
                        Stale(day: day)
                    } else if !all, day.j.ms("finishAt") > day.now {
                        Text("Finish about " + day.hm(day.j.ms("finishAt"))).quiet()
                    }
                    DayStrip(day: day, height: 12).padding(.top, 14)
                }
            }
            .card(.center).widgetURL(.kf("/today"))
        }
    }
}

struct DayBarFace: View {
    let day: Day
    let family: WidgetFamily

    var body: some View {
        let next = Array(([day.current].compactMap { $0 } + day.after(1)).prefix(2))
        VStack(alignment: .leading, spacing: 0) {
            if family == .systemLarge {
                HStack(alignment: .top) {
                    VStack(alignment: .leading, spacing: 0) {
                        Text(day.fmt("EEEE", day.now).uppercased()).sf(12, .semibold).foregroundStyle(.red).widgetAccentable()
                        Text(day.fmt("MMMM d", day.now)).sf(28, .bold)
                    }
                    Spacer(minLength: 0)
                    Stale(day: day).padding(.top, 8)
                    AddButton()
                }
            } else {
                HStack {
                    Text(day.fmt(family == .systemSmall ? "EEE d" : "EEEE d", day.now).uppercased()).sf(13, .semibold).foregroundStyle(.red).widgetAccentable()
                    Spacer(minLength: 4)
                    if day.stale { Stale(day: day) } else { Text(family == .systemSmall ? (day.total > 0 ? "\(day.done) of \(day.total)" : "") : day.progress).quiet() }
                }
            }
            DayStrip(day: day, height: family == .systemSmall ? 16 : family == .systemMedium ? 20 : 24).padding(.top, 13)
            if family != .systemLarge { Spacer(minLength: 4) }
            if next.isEmpty {
                Text(day.blocks.isEmpty ? "Nothing on the calendar today" : "Nothing more today").quiet().padding(.top, family == .systemLarge ? 14 : 0)
            } else if family == .systemSmall {
                VStack(alignment: .leading, spacing: 5) {
                    event(next[0], day.hmc(next[0].ms("start")) + " – " + day.hmc(next[0].ms("end")), filled: false)
                    if next.count > 1 { event(next[1], nil, filled: false) }
                }
            } else if family == .systemMedium {
                HStack(spacing: 8) { ForEach(Array(next.enumerated()), id: \.offset) { event($1, short($1)) } }
            } else {
                VStack(spacing: 6) { ForEach(Array(next.enumerated()), id: \.offset) { event($1, short($1)) } }.padding(.top, 14)
            }
            if family == .systemLarge {
                Rows(items: day.top3, height: 37) { TaskRow(item: $0, goal: $0.str("id") == day.goal?.str("id"), meta: day.meta($0)) }.padding(.top, 8)
                Spacer(minLength: 0)
            }
        }
        .card().widgetURL(.kf("/calendar"))
    }

    /// "Until 12:30 PM" while it runs, else its times.
    private func short(_ b: JSON) -> String { b.ms("start") <= day.now ? "Until " + day.hm(b.ms("end")) : day.range(b.ms("start"), b.ms("end")) }

    private func event(_ b: JSON, _ sub: String?, filled: Bool = true) -> some View {
        Open(day.open(block: b)) { EventBox(block: b, sub: sub.map { Text($0) }, filled: filled) }
    }
}
