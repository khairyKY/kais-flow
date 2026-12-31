import AppIntents
import SwiftUI
import WidgetKit

// The iOS look (Kai, 2026-12-31; mockup in the vault): system type, SF Symbols, system backgrounds and greys,
// round checks. The app gives only its terracotta, the event colours and the flowers; those are made from the
// Android resources at build time (.github/scripts/ios-widget-assets.mjs).

extension Color {
    /// The one accent: the app's terracotta.
    static let brand = Color("kfw_terra")
    static let onBrand = Color("kfw_on_terra")
    static let faint = Color(uiColor: .tertiaryLabel)
    static let pane = Color(uiColor: .tertiarySystemFill)
    static let rule = Color(uiColor: .separator)
    /// A block's own colour (palette C).
    static func block(_ b: JSON) -> Color { Color("kfw_blk_" + Day.swatch(b)) }
}

extension View {
    /// Type in points: a widget's room is fixed, so its type is too.
    func sf(_ size: CGFloat, _ weight: Font.Weight = .regular) -> some View { font(.system(size: size, weight: weight)) }
    /// Quiet second-line text.
    func quiet(_ size: CGFloat = 13) -> some View { sf(size).foregroundStyle(.secondary).lineLimit(1) }
    /// Fills the widget inside its 16 pt margin.
    func card(_ alignment: Alignment = .topLeading) -> some View {
        frame(maxWidth: .infinity, maxHeight: .infinity, alignment: alignment).padding(16)
    }
}

/// A filled shape. On a tinted or clear Home Screen iOS keeps only opacity, and a solid fill would hide its own
/// text there: it turns into a faint pane.
struct Pane<S: Shape>: View {
    let shape: S
    let fill: Color
    @Environment(\.widgetRenderingMode) private var mode
    var body: some View { shape.fill(mode == .fullColor ? fill : Color.white.opacity(0.18)) }
}

/// A garden picture by its key ("wisteria_p80"), in its own colours on a tinted Home Screen too.
struct Art: View {
    let name: String
    let height: CGFloat
    init(_ name: String, _ height: CGFloat) {
        self.name = name
        self.height = height
    }
    var body: some View { picture.scaledToFit().frame(height: height).accessibilityHidden(true) }
    @ViewBuilder private var picture: some View {
        let image = Image("kfw_art_" + name).resizable()
        if #available(iOS 18, *) { image.widgetAccentedRenderingMode(.fullColor) } else { image }
    }
}

// ── taps ──

/// Something that opens the app at a route. Small and Lock Screen widgets take no links, only buttons.
struct Open<Content: View>: View {
    let path: String
    let content: Content
    @Environment(\.widgetFamily) private var family
    init(_ path: String, @ViewBuilder content: () -> Content) {
        self.path = path
        self.content = content()
    }
    var body: some View {
        // The label colour set here: inside a link, "primary" and "secondary" would be shades of the link's blue.
        let plain = content.foregroundStyle(Color(uiColor: .label))
        if family == .systemMedium || family == .systemLarge, let url = URL.kf(path) {
            Link(destination: url) { plain }
        } else {
            Button(intent: OpenIntent(path)) { plain }.buttonStyle(.plain)
        }
    }
}

extension URL {
    static func kf(_ path: String) -> URL? { URL(string: "kfwidget://open" + path) }
}

/// The round check, as Reminders draws it: a real toggle, so it fills at once. A done one stays done here (the
/// app can undo it).
struct Tick: View {
    let done: Bool
    var goal = false
    var size: CGFloat = 20
    let type: String
    let id: String

    var body: some View {
        Toggle(isOn: done, intent: TickIntent(type, id)) { Text(done ? "Done" : "Tick") }
            .toggleStyle(Style(goal: goal, size: size)).disabled(done || id.isEmpty)
    }

    private struct Style: ToggleStyle {
        let goal: Bool
        let size: CGFloat
        func makeBody(configuration: Configuration) -> some View {
            let on = configuration.isOn
            let ink: Color = goal ? .orange : on ? .brand : .faint
            Image(systemName: on ? "checkmark.circle.fill" : "circle").font(.system(size: size, weight: .light)).foregroundStyle(ink).widgetAccentable()
                .frame(width: size, height: size).padding(8).contentShape(Rectangle()).padding(-8)
                .accessibilityElement().accessibilityLabel(on ? "Done" : goal ? "Tick the goal" : "Tick").accessibilityAddTraits(.isButton)
        }
    }
}

/// A capsule button's face: filled (the main one) or grey.
struct Pill: View {
    let text: String
    var icon: String?
    var main = false
    /// Takes the width there is.
    var wide = false
    @Environment(\.widgetRenderingMode) private var mode
    var body: some View {
        HStack(spacing: 5) {
            if let icon { Image(systemName: icon).sf(11, .semibold) }
            Text(text).sf(13, .semibold).lineLimit(1)
        }
        .foregroundStyle(main && mode == .fullColor ? Color.onBrand : .brand).widgetAccentable()
        .padding(.horizontal, wide ? 6 : 14).frame(maxWidth: wide ? .infinity : nil).frame(height: 32)
        .background(Pane(shape: Capsule(), fill: main ? .brand : .pane))
    }
}

/// An icon in a disc: terracotta, or grey for a second-place button.
struct Badge: View {
    let icon: String
    var size: CGFloat = 30
    var main = true
    @Environment(\.widgetRenderingMode) private var mode
    var body: some View {
        Image(systemName: icon).sf(size * 0.5, .semibold).foregroundStyle(main && mode == .fullColor ? Color.onBrand : .brand).widgetAccentable()
            .frame(width: size, height: size).background(Pane(shape: Circle(), fill: main ? .brand : .pane)).accessibilityHidden(true)
    }
}

/// The + in a large widget's corner: capture.
struct AddButton: View {
    var body: some View { Open("/today?kfAction=capture") { Badge(icon: "plus", main: false) }.accessibilityLabel("Add a task") }
}

// ── the header line ──

/// Written over 3 hours ago or offline: when that was. Nothing while it is fresh.
struct Stale: View {
    let day: Day
    var body: some View {
        if day.stale {
            HStack(spacing: 3) {
                Image(systemName: "icloud.slash").sf(10)
                Text(day.hm(day.j.ms("at"))).sf(11).monospacedDigit()
            }
            .foregroundStyle(.secondary).lineLimit(1).fixedSize().accessibilityElement(children: .combine).accessibilityLabel("As of " + day.hm(day.j.ms("at")))
        }
    }
}

/// A small coloured title with its icon, and a quiet word on the right (the time of the data, when it is old).
struct Cap: View {
    let icon: String
    let text: String
    var right = ""
    var color = Color.brand
    var day: Day?
    var body: some View {
        HStack(spacing: 5) {
            Image(systemName: icon).sf(12, .semibold).foregroundStyle(color).widgetAccentable()
            Text(text).sf(13, .semibold).foregroundStyle(color).lineLimit(1).widgetAccentable()
            Spacer(minLength: 4)
            if let day, day.stale { Stale(day: day) } else if !right.isEmpty { Text(right).quiet().monospacedDigit() }
        }
        .frame(height: 18)
    }
}

/// A list's name and its number, as Reminders heads a list.
struct Count: View {
    let text: String
    let number: String
    var color = Color.brand
    var body: some View {
        HStack {
            Text(text).sf(17, .semibold).foregroundStyle(color).lineLimit(1).widgetAccentable()
            Spacer(minLength: 4)
            Text(number).sf(28, .bold).monospacedDigit().foregroundStyle(color == .red ? Color.red : .primary)
        }
        .frame(height: 32)
    }
}

// ── rows ──

/// Rows with a hairline between them that starts at the words and runs off the edge.
struct Rows<Content: View>: View {
    let items: [JSON]
    let height: CGFloat
    var inset: CGFloat = 29
    @ViewBuilder let row: (JSON) -> Content
    var body: some View {
        VStack(spacing: 0) {
            ForEach(Array(items.enumerated()), id: \.offset) { i, item in
                row(item).frame(height: height).overlay(alignment: .top) {
                    if i > 0 { Color.rule.frame(height: 0.5).padding(.leading, inset).padding(.trailing, -16) }
                }
            }
        }
    }
}

/// A task to tick: the circle, its title (the goal's with a star), its time or length.
struct TaskRow: View {
    let item: JSON
    var goal = false
    var star = true
    var meta = ""
    var body: some View {
        let done = item.bool("done")
        HStack(spacing: 9) {
            Tick(done: done, goal: goal, type: "task", id: item.str("id"))
            Open(Day.open(task: item.str("id"))) {
                HStack(spacing: 6) {
                    Text(item.str("title")).sf(15).foregroundStyle(done ? Color.faint : .primary).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
                    if goal, star { Image(systemName: "star.fill").sf(10).foregroundStyle(.orange).widgetAccentable().accessibilityLabel("Goal") }
                    if !meta.isEmpty { Text(meta).quiet().monospacedDigit().fixedSize() }
                }
                .frame(maxHeight: .infinity).contentShape(Rectangle())
            }
        }
    }
}

/// An event as Calendar draws it: the bar and tint of its own colour, its name, a line under it.
struct EventBox: View {
    let block: JSON
    var sub: Text?
    var filled = true
    @Environment(\.widgetRenderingMode) private var mode
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        let color = Color.block(block)
        HStack(spacing: 7) {
            Capsule().fill(color).frame(width: 3.5)
            VStack(alignment: .leading, spacing: 0) {
                Text(block.str("title")).sf(13, .semibold).strikethrough(block.bool("done")).lineLimit(1)
                if let sub { sub.quiet(12).monospacedDigit() }
            }
            Spacer(minLength: 0)
        }
        .fixedSize(horizontal: false, vertical: true)
        .padding(filled ? EdgeInsets(top: 4, leading: 4, bottom: 4, trailing: 7) : EdgeInsets())
        .background { if filled { RoundedRectangle(cornerRadius: 7).fill(mode == .fullColor ? color.opacity(scheme == .dark ? 0.28 : 0.18) : Color.white.opacity(0.14)) } }
    }
}

// ── numbers and shapes ──

/// A live countdown to `to` ("19:42").
struct Countdown: View {
    /// The review pictures stand at a made-up time, where a live clock would read 0:00.
    nonisolated(unsafe) static var still = false
    let to: Int64
    let now: Int64
    var body: some View {
        if Self.still {
            let s = Int(max(0, to - now) / 1000)
            Text(s >= 3600 ? String(format: "%d:%02d:%02d", s / 3600, s / 60 % 60, s % 60) : String(format: "%d:%02d", s / 60, s % 60)).monospacedDigit()
        } else {
            Text(timerInterval: Day.date(min(now, to))...Day.date(to), countsDown: true).monospacedDigit()
        }
    }
}

/// A progress ring with something in the middle.
struct Ring<Content: View>: View {
    let part: Double
    let size: CGFloat
    let width: CGFloat
    @ViewBuilder let content: Content
    var body: some View {
        ZStack {
            Circle().stroke(Color.pane, lineWidth: width)
            Circle().trim(from: 0, to: min(1, max(0, part))).stroke(Color.brand, style: StrokeStyle(lineWidth: width, lineCap: .round))
                .rotationEffect(.degrees(-90)).widgetAccentable()
            VStack(spacing: 0) { content }.padding(width)
        }
        .padding(width / 2).frame(width: size, height: size)
    }
}

/// A flat progress line.
struct Bar: View {
    let part: Double
    var body: some View {
        GeometryReader { g in
            Capsule().fill(Color.pane)
            Capsule().fill(Color.brand).frame(width: g.size.width * min(1, max(0, part))).widgetAccentable()
        }
        .frame(height: 6)
    }
}

/// A day from 7 to 11 PM (wider if its blocks are) as one strip: blocks in their colours, now as a red line.
struct DayStrip: View {
    let day: Day
    var blocks: [JSON]?
    var height: CGFloat = 14
    var hours = true
    @Environment(\.widgetRenderingMode) private var mode

    var body: some View {
        let list = blocks ?? day.blocks
        let zero = day.midnight(day.now)
        let minute: (Int64) -> Double = { min(1440, max(0, Double($0 - zero) / 60_000)) }
        let first = list.map { minute($0.ms("start")) }.min() ?? 420, last = list.map { minute($0.ms("end")) }.max() ?? 1380
        let from = min(420, floor(first / 60) * 60), to = max(1380, ceil(last / 60) * 60)
        let now = minute(day.now)
        VStack(spacing: 5) {
            GeometryReader { g in
                let x: (Double) -> CGFloat = { g.size.width * CGFloat(($0 - from) / (to - from)) }
                RoundedRectangle(cornerRadius: 5).fill(Color.pane)
                ForEach(Array(list.enumerated()), id: \.offset) { _, b in
                    let a = x(minute(b.ms("start"))), z = x(minute(b.ms("end")))
                    RoundedRectangle(cornerRadius: 4).fill(mode == .fullColor ? Color.block(b) : Color.white.opacity(0.65)).frame(width: max(3, z - a - 1)).offset(x: a)
                }
                if now >= from, now <= to {
                    Capsule().fill(.red).frame(width: 2, height: height + 8).offset(x: x(now) - 1, y: -4).widgetAccentable()
                }
            }
            .frame(height: height)
            if hours {
                GeometryReader { g in
                    ForEach([8, 12, 16, 20], id: \.self) { h in
                        Text(day.h24 ? "\(h)" : "\((h + 11) % 12 + 1)").sf(11).foregroundStyle(.secondary).fixedSize()
                            .position(x: g.size.width * CGFloat((Double(h) * 60 - from) / (to - from)), y: 6)
                    }
                }
                .frame(height: 12)
            }
        }
        .accessibilityHidden(true)
    }
}

// ── states ──

/// Nothing to show: an icon, what that means, and what to do about it.
struct Quiet: View {
    let icon: String
    let title: String
    var line = ""
    var button = ""
    var path = "/today"
    var body: some View {
        VStack(spacing: 4) {
            Image(systemName: icon).sf(24).foregroundStyle(.secondary).padding(.bottom, 2)
            Text(title).sf(15, .semibold).multilineTextAlignment(.center).lineLimit(2)
            if !line.isEmpty { Text(line).sf(12).foregroundStyle(.secondary).multilineTextAlignment(.center).lineLimit(2) }
            if !button.isEmpty { Open(path) { Pill(text: button, main: true) }.padding(.top, 6) }
        }
        .card(.center).widgetURL(.kf(path))
    }
}

struct SignedOut: View {
    var body: some View { Quiet(icon: "person.crop.circle", title: "Sign in to see your day", button: "Open") }
}

/// Before the app has written anything; or the app was signed without the folder it shares with its widgets.
struct Waiting: View {
    var body: some View {
        Quiet(icon: Store.folder == nil ? "exclamationmark.triangle" : "hourglass", title: Store.folder == nil ? "Can’t reach the app’s data" : "Open the app once to start")
    }
}
