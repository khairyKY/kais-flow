import SwiftUI
import WidgetKit

struct DayEntry: TimelineEntry {
    let date: Date
    let snap: JSON?
}

/// Every widget reads the one snapshot. Nothing can push to a free-signed app, so the timeline carries each
/// moment already known to change something; the app's own writes and the ticks reload it.
struct DayProvider: TimelineProvider {
    let step: Int

    func placeholder(in context: Context) -> DayEntry { DayEntry(date: .now, snap: nil) }
    func getSnapshot(in context: Context, completion: @escaping (DayEntry) -> Void) { completion(DayEntry(date: .now, snap: Store.snapshot())) }
    func getTimeline(in context: Context, completion: @escaping (Timeline<DayEntry>) -> Void) {
        let snap = Store.snapshot()
        let now = Date.now
        let later = snap.map { Day($0, now: Int64(now.timeIntervalSince1970 * 1000)).changes(step: step) } ?? []
        completion(Timeline(entries: [DayEntry(date: now, snap: snap)] + later.prefix(120).map { DayEntry(date: Day.date($0), snap: snap) }, policy: .atEnd))
    }
}

/// One entry in the widget gallery. `id` is the Android widget's own kind name; never change one, iOS ties
/// the widgets already placed to it.
struct Kind {
    let id: String
    let name: String
    let about: String
    let families: [WidgetFamily]
    /// Minutes between redraws for a face with a now line or a progress line; 0 = only when something changes.
    var step = 0

    static let goal = Kind(id: "goal", name: "Goal of the Day", about: "The one thing for today. Tick it here.", families: [.systemSmall, .systemMedium, .accessoryRectangular, .accessoryInline])
    static let check = Kind(id: "check", name: "Checklist", about: "Today’s tasks, to tick from here.", families: [.systemSmall, .systemMedium, .systemLarge])
    static let top = Kind(id: "top", name: "Top 3", about: "Your three for today, and how many are done.", families: [.systemMedium, .accessoryRectangular])
    static let nowcard = Kind(id: "nowcard", name: "Now and Next", about: "What’s on, how long is left, and what follows.", families: [.systemSmall, .systemMedium, .systemLarge])
    static let now = Kind(id: "now", name: "Now", about: "The block you’re in. Start a focus round or finish it.", families: [.systemMedium], step: 15)
    static let next = Kind(id: "next", name: "Up Next", about: "The date and your next event.", families: [.systemSmall, .accessoryRectangular, .accessoryInline])
    static let progress = Kind(id: "progress", name: "Day Progress", about: "How much is done and when you’ll finish.", families: [.systemMedium], step: 15)
    static let daybar = Kind(id: "daybar", name: "Day Bar", about: "Your whole day as one bar.", families: [.systemSmall, .systemMedium, .systemLarge, .accessoryRectangular], step: 15)
    static let agenda = Kind(id: "agenda", name: "Agenda", about: "Today’s calendar from now on.", families: [.systemMedium, .systemLarge], step: 15)
    static let week = Kind(id: "week", name: "Week", about: "This week and how full each day is.", families: [.systemMedium])
    static let countdown = Kind(id: "countdown", name: "Countdown", about: "Days until your next big date.", families: [.systemSmall, .accessoryRectangular, .accessoryInline])
    static let capture = Kind(id: "capture", name: "Capture", about: "Add a task by typing, talking or writing.", families: [.systemSmall, .systemMedium, .accessoryCircular])
    static let paper = Kind(id: "paper", name: "Paper Page", about: "Write by hand and turn it into tasks.", families: [.systemSmall, .accessoryCircular])
    static let ask = Kind(id: "ask", name: "Ask", about: "Ask about your day.", families: [.systemMedium])
    static let focus = Kind(id: "focus", name: "Focus", about: "Your focus round, live.", families: [.systemSmall, .accessoryRectangular])
    static let routines = Kind(id: "routines", name: "Routines", about: "Today’s routines, to tick from here.", families: [.systemSmall, .systemMedium])
    static let streak = Kind(id: "streak", name: "Streak", about: "Your longest running streak.", families: [.systemSmall, .accessoryCircular])
    static let inbox = Kind(id: "inbox", name: "Inbox", about: "How much is waiting to be sorted.", families: [.systemSmall, .accessoryCircular])
    static let overdue = Kind(id: "overdue", name: "Overdue", about: "What’s late, and one button to replan it.", families: [.systemSmall])
    static let slipping = Kind(id: "slipping", name: "Slipping", about: "What has gone quiet.", families: [.systemSmall])
    static let ritual = Kind(id: "ritual", name: "Plan and Shut Down", about: "Plan in the morning, shut down in the evening.", families: [.systemMedium])
    static let journal = Kind(id: "journal", name: "One Line", about: "One line about today.", families: [.systemMedium])
    static let memory = Kind(id: "memory", name: "A While Ago", about: "Something you wrote, back again.", families: [.systemMedium])
    static let pressed = Kind(id: "pressed", name: "Pressed", about: "The last project you finished.", families: [.systemSmall])
    static let season = Kind(id: "season", name: "Season", about: "The season outside.", families: [.systemSmall])
    static let herday = Kind(id: "herday", name: "Partner’s Day", about: "Their day beside yours, and when you’re both free.", families: [.systemMedium], step: 15)

    static let all: [Kind] = [goal, check, top, nowcard, now, next, progress, daybar, agenda, week, countdown, capture, paper, ask,
                              focus, routines, streak, inbox, overdue, slipping, ritual, journal, memory, pressed, season, herday]
}

/// A kind at a size. The gallery app draws the same view for the review pictures.
struct Face: View {
    let kind: String
    let family: WidgetFamily
    let snap: JSON?
    let now: Int64

    private static let needsNoData: Set<String> = ["capture", "paper", "ask"]
    static let lock: Set<WidgetFamily> = [.accessoryCircular, .accessoryRectangular, .accessoryInline]
    static let background = Color(uiColor: .secondarySystemGroupedBackground)

    var body: some View {
        let day = Day(snap ?? [:], now: now)
        let ready = snap != nil && day.signedIn || Self.needsNoData.contains(kind)
        if Self.lock.contains(family) {
            LockFace(kind: kind, family: family, day: ready ? day : nil)
        } else if ready {
            face(day)
        } else if snap == nil {
            Waiting()
        } else {
            SignedOut()
        }
    }

    @ViewBuilder private func face(_ day: Day) -> some View {
        switch kind {
        case "goal", "check", "top", "nowcard", "now", "next", "progress", "daybar": today(day)
        case "agenda": AgendaFace(day: day, large: family == .systemLarge)
        case "week": WeekFace(day: day)
        case "countdown": CountdownFace(day: day)
        case "capture": CaptureFace(family: family)
        case "paper": PaperFace()
        case "ask": AskFace()
        case "focus": FocusFace(day: day)
        case "routines": RoutinesFace(day: day, family: family)
        default: rest(day)
        }
    }

    @ViewBuilder private func today(_ day: Day) -> some View {
        switch kind {
        case "goal": GoalFace(day: day, family: family)
        case "check": CheckFace(day: day, family: family)
        case "top": TopFace(day: day)
        case "nowcard": NowCardFace(day: day, family: family)
        case "now": NowFace(day: day)
        case "next": NextFace(day: day)
        case "progress": ProgressFace(day: day)
        default: DayBarFace(day: day, family: family)
        }
    }

    @ViewBuilder private func rest(_ day: Day) -> some View {
        switch kind {
        case "streak": StreakFace(day: day)
        case "inbox": InboxFace(day: day)
        case "overdue": OverdueFace(day: day)
        case "slipping": SlippingFace(day: day)
        case "ritual": RitualFace(day: day)
        case "journal": JournalFace(day: day)
        case "memory": MemoryFace(day: day)
        case "pressed": PressedFace(day: day)
        case "season": SeasonFace(day: day)
        case "herday": PartnerFace(day: day)
        default: Waiting()
        }
    }
}

struct KindView: View {
    let kind: String
    let entry: DayEntry
    @Environment(\.widgetFamily) private var family
    var body: some View {
        Face(kind: kind, family: family, snap: entry.snap, now: Int64(entry.date.timeIntervalSince1970 * 1000))
            .containerBackground(for: .widget) { Face.background }
    }
}
