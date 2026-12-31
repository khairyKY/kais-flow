import ActivityKit
import SwiftUI
import WidgetKit

struct IslandWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: RoundAttributes.self) { context in
            let face = IslandFace(round: visible(context))
            VStack(spacing: 8) {
                HStack {
                    VStack(alignment: .leading, spacing: 3) {
                        face.caption
                        face.title
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    face.clock(36, width: 112)
                }
                face.bar
                face.buttons
            }
            .padding(16)
            .activityBackgroundTint(Color(uiColor: .systemBackground))
            .widgetURL(.kf("/focus"))
        } dynamicIsland: { context in
            let face = IslandFace(round: visible(context))
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    face.caption.padding(.leading, 6).environment(\.colorScheme, .dark) // clear of the round corner
                }
                DynamicIslandExpandedRegion(.trailing) {
                    face.clock(27, width: 84).foregroundStyle(.white).environment(\.colorScheme, .dark)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(alignment: .leading, spacing: 8) {
                        face.title
                        face.bar
                        face.buttons
                    }
                    .foregroundStyle(.white)
                    .environment(\.colorScheme, .dark)
                }
            } compactLeading: {
                face.ring.environment(\.colorScheme, .dark)
            } compactTrailing: {
                face.compactClock
                    .frame(width: 52, alignment: .trailing)
                    .environment(\.colorScheme, .dark)
            } minimal: {
                face.ring.environment(\.colorScheme, .dark)
            }
            .keylineTint(.brand)
            .widgetURL(.kf("/focus"))
        }
    }

    private func visible(_ context: ActivityViewContext<RoundAttributes>) -> Round {
        context.isStale ? context.state.settled(at: .distantFuture) : context.state
    }
}

@MainActor
private struct IslandFace {
    let round: Round
    private let sage = Color("kfw_sage")

    private var interval: ClosedRange<Date>? {
        round.endsAt.map { $0.addingTimeInterval(-round.full)...$0 }
    }

    private var partLeft: Double {
        min(1, max(0, round.left / max(1, round.full)))
    }

    private var captionText: String {
        switch round.phase {
        case .focus: return "Focus \(round.n) of \(round.of)"
        case .paused: return "Paused"
        case .over: return "Round \(round.n) done"
        case .rest: return "Break"
        case .restOver: return "Break over"
        case .finished: return "Done"
        }
    }

    private var phaseColor: Color {
        switch round.phase {
        case .rest, .restOver: return sage
        case .paused: return .secondary
        default: return .brand
        }
    }

    var caption: some View {
        Text(captionText).sf(14, .semibold).foregroundStyle(phaseColor).lineLimit(1)
    }

    var title: some View {
        HStack(spacing: 5) {
            Text(round.phase == .finished ? "Next: \(round.next)" : round.title)
                .sf(17, .semibold).lineLimit(1).layoutPriority(1)
            if round.phase == .finished {
                Text("\(round.title) is ticked").quiet(11)
            }
        }
    }

    private var pausedTime: String {
        let seconds = Int(ceil(round.left))
        return String(format: "%d:%02d", seconds / 60, seconds % 60)
    }

    @ViewBuilder private var countdown: some View {
        if let interval {
            Text(timerInterval: interval, countsDown: true, showsHours: false).multilineTextAlignment(.trailing)
        } else {
            Text(round.phase == .paused ? pausedTime : "0:00")
        }
    }

    /// Always a set width: a running timer's own width is endless, and fixedSize() on it crashes the extension.
    func clock(_ size: CGFloat, width: CGFloat) -> some View {
        countdown.sf(size, .semibold).monospacedDigit().lineLimit(1).minimumScaleFactor(0.6)
            .frame(width: width, alignment: .trailing)
    }

    var compactClock: some View {
        Group {
            switch round.phase {
            case .over, .finished: Text("Done")
            case .restOver: Text("Ready")
            default: countdown
            }
        }
        .sf(15, .semibold).monospacedDigit().lineLimit(1).minimumScaleFactor(0.75)
        .foregroundStyle(round.phase == .paused ? Color.secondary : .white)
    }

    var ring: some View {
        Group {
            if let interval {
                ProgressView(timerInterval: interval, countsDown: true) {
                    EmptyView()
                } currentValueLabel: {
                    if round.phase == .rest { Image(systemName: "cup.and.saucer.fill").sf(9, .semibold) }
                }
                .progressViewStyle(.circular).tint(phaseColor).foregroundStyle(sage)
            } else if round.phase == .paused {
                Ring(part: partLeft, size: 23, width: 1.5) {
                    Image(systemName: "pause.fill").sf(9, .semibold).foregroundStyle(.secondary)
                }
            } else {
                Ring(part: 0, size: 23, width: 1.5) {
                    Image(systemName: round.phase == .restOver ? "cup.and.saucer.fill" : "checkmark")
                        .sf(11, .semibold).foregroundStyle(phaseColor)
                }
            }
        }
        .frame(width: 23, height: 23)
        .accessibilityLabel(Text(captionText))
    }

    var bar: some View {
        let count = round.of * 2 - 1
        let minutes = (0..<count).map { $0.isMultiple(of: 2) ? round.focusMin : round.breakMin }
        let current = (round.n - 1) * 2 + (round.phase == .rest || round.phase == .restOver ? 1 : 0)
        return GeometryReader { g in
            let unit = max(0, g.size.width - CGFloat(count - 1) * 3) / CGFloat(max(1, minutes.reduce(0, +)))
            HStack(spacing: 3) {
                ForEach(0..<count, id: \.self) { i in
                    segment(i, current: current, color: i.isMultiple(of: 2) ? .brand : sage)
                        .frame(width: unit * CGFloat(minutes[i]), height: 7)
                }
            }
        }
        .frame(height: 7)
        .accessibilityHidden(true)
    }

    @ViewBuilder private func segment(_ i: Int, current: Int, color: Color) -> some View {
        if i == current, let interval {
            ProgressView(timerInterval: interval, countsDown: false) {
                EmptyView()
            } currentValueLabel: {
                EmptyView()
            }
            .progressViewStyle(.linear).tint(color).scaleEffect(x: 1, y: 2)
            .frame(height: 7).clipShape(Capsule())
        } else if i == current && round.phase == .paused {
            GeometryReader { g in
                Capsule().fill(color.opacity(0.3))
                Capsule().fill(color).frame(width: g.size.width * (1 - partLeft))
            }
        } else {
            Capsule().fill(color.opacity(i <= current ? 1 : 0.3))
        }
    }

    var buttons: some View {
        HStack(spacing: 8) {
            switch round.phase {
            case .focus:
                button("Pause", .pause)
                button("Done", .done, filled: true)
            case .paused:
                button("Resume", .resume, filled: true)
                button("Done", .done)
            case .over:
                button("\(round.moreMin) more min", .more)
                button("Start break", .startBreak, filled: true)
            case .rest:
                button("Skip", .skip)
            case .restOver:
                button("Start round \(round.n + 1)", .startRound, filled: true)
            case .finished:
                button("Finish", .finish)
                button("Start next", .startNext, filled: true)
            }
        }
    }

    private func button(_ title: String, _ order: Order, filled: Bool = false) -> some View {
        Button(intent: RoundIntent(order, round.seq)) {
            Text(title).sf(15, .semibold).lineLimit(1)
                .foregroundStyle(filled ? Color.onBrand : .brand)
                .frame(maxWidth: .infinity).frame(height: 38)
                .background(filled ? Color.brand : .pane, in: Capsule())
        }
        .buttonStyle(.plain)
    }
}
