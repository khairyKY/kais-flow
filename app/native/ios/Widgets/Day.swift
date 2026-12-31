import Foundation

/// The snapshot as it reads at one moment: Snap.java's reads and Render.java's picks from it.
struct Day {
    static let staleMs: Int64 = 3 * 60 * 60 * 1000

    let j: JSON
    let now: Int64
    private let zone: TimeZone
    private let cal: Calendar

    init(_ j: JSON, now: Int64) {
        self.j = j
        self.now = now
        zone = TimeZone(identifier: j.str("zone")) ?? TimeZone(identifier: "Africa/Cairo")!
        var c = Calendar(identifier: .gregorian)
        c.timeZone = zone
        cal = c
    }

    var signedIn: Bool { j["signedIn"] == nil || j.bool("signedIn") }
    /// Written on an earlier day: the day's lists aren't today's any more.
    var newDay: Bool { j.str("day") != day(now) }
    /// Older than 3 hours, or written while offline.
    var stale: Bool { j.bool("offline") || now - j.ms("at") > Self.staleMs }

    // ── the clock ──

    private static var formats: [String: DateFormatter] = [:]
    private static let formatsLock = NSLock()

    func fmt(_ pattern: String, _ t: Int64) -> String {
        Self.formatsLock.lock()
        defer { Self.formatsLock.unlock() }
        let key = zone.identifier + pattern
        let f = Self.formats[key] ?? {
            let f = DateFormatter()
            f.locale = Locale(identifier: "en_US_POSIX")
            f.timeZone = zone
            f.dateFormat = pattern
            Self.formats[key] = f
            return f
        }()
        return f.string(from: Self.date(t))
    }

    static func date(_ t: Int64) -> Date { Date(timeIntervalSince1970: Double(t) / 1000) }
    private static func ms(_ d: Date) -> Int64 { Int64(d.timeIntervalSince1970 * 1000) }

    var h24: Bool { j.bool("hour24") }
    func day(_ t: Int64) -> String { fmt("yyyy-MM-dd", t) }
    func hm(_ t: Int64) -> String { fmt(h24 ? "HH:mm" : "h:mm a", t) }
    /// Without AM / PM, for a block's time on a row.
    func hmc(_ t: Int64) -> String { fmt(h24 ? "HH:mm" : "h:mm", t) }
    func hourLabel(_ t: Int64) -> String { fmt(h24 ? "HH:mm" : "h a", t) }
    func range(_ a: Int64, _ b: Int64) -> String {
        if b <= a { return hm(a) }
        return (h24 || fmt("a", a) == fmt("a", b) ? hmc(a) : hm(a)) + " – " + hm(b)
    }
    func minutes(_ t: Int64) -> Int {
        let c = cal.dateComponents([.hour, .minute], from: Self.date(t))
        return c.hour! * 60 + c.minute!
    }
    func midnight(_ t: Int64, plus days: Int = 0) -> Int64 {
        Self.ms(cal.date(byAdding: .day, value: days, to: cal.startOfDay(for: Self.date(t)))!)
    }
    /// `h` o'clock on today's date (right on a clock-change day too).
    func today(at h: Int) -> Int64 { Self.ms(cal.date(bySettingHour: h, minute: 0, second: 0, of: Self.date(now)) ?? Self.date(now)) }
    /// The seven midnights Monday to Sunday around today.
    var week: [Int64] {
        let back = (cal.component(.weekday, from: Self.date(now)) + 5) % 7
        return (0..<7).map { midnight(now, plus: $0 - back) }
    }
    func daysUntil(_ t: Int64) -> Int {
        cal.dateComponents([.day], from: Self.date(midnight(now)), to: Self.date(midnight(t))).day ?? 0
    }

    // ── the day ──

    var goal: JSON? { newDay ? nil : j.obj("goal") }
    /// The Top 3 in order, the goal first; none on a new day the app hasn't seen.
    var top3: [JSON] { newDay ? [] : (goal.map { [$0] } ?? []) + j.arr("picks") }
    var picks: [JSON] { newDay ? [] : j.arr("picks") }
    var tasks: [JSON] { newDay ? [] : j.arr("tasks") }
    var done: Int { newDay ? 0 : j.obj("progress")?.int("done") ?? 0 }
    var total: Int { newDay ? 0 : j.obj("progress")?.int("total") ?? 0 }
    /// "1 of 8 done"; "" before anything is planned.
    var progress: String { total == 0 ? "" : "\(done) of \(total) done" }
    var overdue: Int { j.obj("overdue")?.int("count") ?? 0 }

    /// Today's timed blocks, and one still running from yesterday.
    var blocks: [JSON] {
        let today = day(now)
        return j.arr("blocks").filter { day($0.ms("start")) == today || ($0.ms("end") > now && $0.ms("start") < now) }
    }
    var running: JSON? { blocks.first { $0.ms("start") <= now && now < $0.ms("end") && !$0.bool("done") } }
    var upcoming: [JSON] { blocks.filter { $0.ms("start") > now && !$0.bool("done") } }
    /// What the Now card shows: the running block, else the next one.
    var current: JSON? { running ?? upcoming.first }
    /// Up to `n` blocks after `current`.
    func after(_ n: Int) -> [JSON] { Array((running == nil ? Array(upcoming.dropFirst()) : upcoming).prefix(n)) }

    /// The goal's or a task's times ("1:30–3:30 PM"), and a length ("1h 30m"); "" without one.
    func times(_ o: JSON) -> String { o.ms("start") <= 0 ? "" : range(o.ms("start"), o.ms("end")) }
    static func length(_ o: JSON) -> String {
        let a = o.ms("start"), b = o.ms("end")
        guard a > 0, b > a else { return "" }
        let m = Int((b - a) / 60_000)
        return m < 60 ? "\(m)m" : "\(m / 60)h" + (m % 60 > 0 ? " \(m % 60)m" : "")
    }

    // ── block colours (palette C; Render.java SWATCHES and LEGACY) ──

    static let swatches: Set<String> = ["rose", "clay", "ochre", "olive", "fern", "lagoon", "cornflower", "iris",
                                        "wine", "rust", "honey", "moss", "pine", "tide", "indigo", "heather"]
    /// The app writes these names; anything else is a very old snapshot: Iris.
    static func swatch(_ b: JSON, or other: String = "iris") -> String {
        let c = b.str("color").lowercased()
        return swatches.contains(c) ? c : other
    }

    // ── taps ──

    static func open(task id: String) -> String { "/today?task=" + id }
    func open(block b: JSON) -> String {
        b.str("taskId").isEmpty ? "/calendar?date=" + day(b.ms("start")) : Self.open(task: b.str("taskId"))
    }

    // ── when something drawn changes ──

    /// Every moment in the next day and a half when a face changes, for the timeline. `step`: also every so
    /// many minutes for the next 12 hours (a now line, a progress line), 0 = none.
    func changes(step: Int) -> [Int64] {
        var out: Set<Int64> = [midnight(now, plus: 1), midnight(now, plus: 2), today(at: 17), j.ms("at") + Self.staleMs + 1]
        for b in j.arr("blocks") { out.formUnion([b.ms("start"), b.ms("end")]) }
        if let f = j.obj("focus"), f.str("state") == "running" {
            let end = max(f.ms("endsAt"), f.ms("breakEndsAt"))
            out.insert(end)
            var t = now + 60_000
            while t < end, t < now + 3_600_000 {
                out.insert(t)
                t += 60_000
            }
        }
        if let p = j.obj("partner") {
            for b in p.arr("blocks") { out.formUnion([b.ms("start"), b.ms("end")]) }
            out.formUnion([p.ms("at") + 24 * 3_600_000 + 1, p.ms("pausedUntil"), p.obj("status")?.ms("until") ?? 0, p.obj("free")?.ms("end") ?? 0])
        }
        if step > 0 {
            let every = Int64(step) * 60_000
            for n in 1...Int64(12 * 60 / step) { out.insert((now / every + n) * every) }
        }
        return out.filter { $0 > now && $0 < now + 36 * 3_600_000 }.sorted()
    }
}
