import SwiftUI
import WidgetKit

/// One extension for all of them (each extension costs a free Apple ID one of its ten weekly app IDs). A bundle
/// holds ten at most, so they come in three.
@main
struct KfWidgets: WidgetBundle {
    var body: some Widget {
        DayWidgets().body
        PlanWidgets().body
        LifeWidgets().body
        if #available(iOS 18, *) { StartFocusControl() }
    }
}

extension Kind {
    @MainActor var configuration: some WidgetConfiguration {
        StaticConfiguration(kind: id, provider: DayProvider(step: step)) { KindView(kind: id, entry: $0) }
            .configurationDisplayName(name).description(about).supportedFamilies(families).contentMarginsDisabled()
    }
}

struct DayWidgets: WidgetBundle {
    var body: some Widget {
        GoalWidget()
        CheckWidget()
        TopWidget()
        NowcardWidget()
        NowWidget()
        NextWidget()
        ProgressWidget()
        DaybarWidget()
        AgendaWidget()
    }
}

struct PlanWidgets: WidgetBundle {
    var body: some Widget {
        WeekWidget()
        CountdownWidget()
        CaptureWidget()
        PaperWidget()
        AskWidget()
        FocusWidget()
        RoutinesWidget()
        StreakWidget()
        InboxWidget()
    }
}

struct LifeWidgets: WidgetBundle {
    var body: some Widget {
        OverdueWidget()
        SlippingWidget()
        RitualWidget()
        JournalWidget()
        MemoryWidget()
        PressedWidget()
        SeasonWidget()
        HerdayWidget()
        IslandWidget()
    }
}

struct GoalWidget: Widget { var body: some WidgetConfiguration { Kind.goal.configuration } }
struct CheckWidget: Widget { var body: some WidgetConfiguration { Kind.check.configuration } }
struct TopWidget: Widget { var body: some WidgetConfiguration { Kind.top.configuration } }
struct NowcardWidget: Widget { var body: some WidgetConfiguration { Kind.nowcard.configuration } }
struct NowWidget: Widget { var body: some WidgetConfiguration { Kind.now.configuration } }
struct NextWidget: Widget { var body: some WidgetConfiguration { Kind.next.configuration } }
struct ProgressWidget: Widget { var body: some WidgetConfiguration { Kind.progress.configuration } }
struct DaybarWidget: Widget { var body: some WidgetConfiguration { Kind.daybar.configuration } }
struct AgendaWidget: Widget { var body: some WidgetConfiguration { Kind.agenda.configuration } }
struct WeekWidget: Widget { var body: some WidgetConfiguration { Kind.week.configuration } }
struct CountdownWidget: Widget { var body: some WidgetConfiguration { Kind.countdown.configuration } }
struct CaptureWidget: Widget { var body: some WidgetConfiguration { Kind.capture.configuration } }
struct PaperWidget: Widget { var body: some WidgetConfiguration { Kind.paper.configuration } }
struct AskWidget: Widget { var body: some WidgetConfiguration { Kind.ask.configuration } }
struct FocusWidget: Widget { var body: some WidgetConfiguration { Kind.focus.configuration } }
struct RoutinesWidget: Widget { var body: some WidgetConfiguration { Kind.routines.configuration } }
struct StreakWidget: Widget { var body: some WidgetConfiguration { Kind.streak.configuration } }
struct InboxWidget: Widget { var body: some WidgetConfiguration { Kind.inbox.configuration } }
struct OverdueWidget: Widget { var body: some WidgetConfiguration { Kind.overdue.configuration } }
struct SlippingWidget: Widget { var body: some WidgetConfiguration { Kind.slipping.configuration } }
struct RitualWidget: Widget { var body: some WidgetConfiguration { Kind.ritual.configuration } }
struct JournalWidget: Widget { var body: some WidgetConfiguration { Kind.journal.configuration } }
struct MemoryWidget: Widget { var body: some WidgetConfiguration { Kind.memory.configuration } }
struct PressedWidget: Widget { var body: some WidgetConfiguration { Kind.pressed.configuration } }
struct SeasonWidget: Widget { var body: some WidgetConfiguration { Kind.season.configuration } }
struct HerdayWidget: Widget { var body: some WidgetConfiguration { Kind.herday.configuration } }
