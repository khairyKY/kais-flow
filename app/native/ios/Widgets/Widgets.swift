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

/// One entry in the widget gallery. `kind` is the Android widget's own kind name; never change one, iOS ties
/// the widgets already placed to it.
struct Kind {
    let id: String
    let name: String
    let about: String
    let families: [WidgetFamily]
    /// Minutes between redraws for a face with a now line or a progress line; 0 = only when something changes.
    var step = 0
}

/// A kind at a size. The gallery app draws the same view for the review pictures.
struct Face: View {
    let kind: String
    let family: WidgetFamily
    let snap: JSON?
    let now: Int64

    private static let needsNoData: Set<String> = ["capture", "paper", "ask", "season"]

    var body: some View {
        if let snap {
            let day = Day(snap, now: now)
            if !day.signedIn, !Self.needsNoData.contains(kind) { SignedOut() } else { face(day) }
        } else {
            Waiting()
        }
    }

    @ViewBuilder private func face(_ day: Day) -> some View {
        switch kind {
        case "agenda": AgendaFace(day: day, large: family == .systemLarge)
        case "check": CheckFace(day: day)
        default: Waiting()
        }
    }

    /// The paper behind it; the goal's card is gold.
    static func paper(_ kind: String, _ family: WidgetFamily) -> some View {
        let gold = kind == "goal" && family == .systemSmall
        return ZStack {
            Color.kf(gold ? "goal" : "parchment")
            ContainerRelativeShape().strokeBorder(Color.kf(gold ? "line_goal" : "line_frame"), lineWidth: 1)
        }
    }
}

struct KindView: View {
    let kind: String
    let entry: DayEntry
    @Environment(\.widgetFamily) private var family
    var body: some View {
        Face(kind: kind, family: family, snap: entry.snap, now: Int64(entry.date.timeIntervalSince1970 * 1000))
            .containerBackground(for: .widget) { Face.paper(kind, family) }
    }
}

extension Kind {
    @MainActor var configuration: some WidgetConfiguration {
        StaticConfiguration(kind: id, provider: DayProvider(step: step)) { KindView(kind: id, entry: $0) }
            .configurationDisplayName(name).description(about).supportedFamilies(families).contentMarginsDisabled()
    }

    static let agenda = Kind(id: "agenda", name: "Agenda", about: "Todayâ€™s column as the calendar draws it, from now on.", families: [.systemMedium, .systemLarge], step: 15)

    static let check = Kind(id: "check", name: "Checklist", about: "Today’s tasks, to tick from here.", families: [.systemMedium])

    static let all: [Kind] = [check, agenda]
}

struct AgendaWidget: Widget { var body: some WidgetConfiguration { Kind.agenda.configuration } }
struct CheckWidget: Widget { var body: some WidgetConfiguration { Kind.check.configuration } }

struct CheckFace: View {
    let day: Day
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Head("star", "Today", day.progress, stale: day) { AddButton() }
            Rows(items: Array((day.top3 + day.tasks).prefix(3)))
        }
        .card(stale: day.stale)
    }
}
