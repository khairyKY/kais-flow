import AppIntents
import SwiftUI
import WidgetKit

// The family style's shared pieces (res/layout/kfw_*.xml, Render.java). Colours and art come from the
// Android resources at build time (.github/scripts/ios-widget-assets.mjs), so both phones follow one source.

extension Color {
    /// `kfw_<name>` from values{,-night}/kfw_colors.xml and kfw_palette.xml.
    static func kf(_ name: String) -> Color { Color("kfw_" + name) }
}

extension Font {
    static func serif(_ size: CGFloat, italic: Bool = false) -> Font {
        let f = Font.system(size: size, weight: italic ? .regular : .bold, design: .serif)
        return italic ? f.italic() : f
    }
    static func hand(_ size: CGFloat) -> Font { .custom("Caveat-Regular", fixedSize: size) }
}

/// A one-line text in the family's sizes.
struct Label: View {
    enum Style { case cap, quiet, meta, time, title }
    let text: String
    let style: Style
    var size: CGFloat?
    var color: String?

    init(_ text: String, _ style: Style, size: CGFloat? = nil, color: String? = nil) {
        self.text = text
        self.style = style
        self.size = size
        self.color = color
    }

    var body: some View {
        let (base, ink, weight): (CGFloat, String, Font.Weight) = switch style {
        case .cap: (13, "ink", .medium)
        case .quiet: (12.5, "ink_faint", .regular)
        case .meta: (12, "ink_muted", .regular)
        case .time: (11.5, "ink_faint", .regular)
        case .title: (14, "ink", .regular)
        }
        Text(text).font(.system(size: size ?? base, weight: weight)).monospacedDigit().foregroundStyle(Color.kf(color ?? ink)).lineLimit(1)
    }
}

/// A filled shape with a line round it. On a tinted or clear Home Screen iOS keeps only opacity, so there a
/// solid fill would hide its own text: it turns into a faint pane.
struct Pane<S: InsettableShape>: View {
    let shape: S
    let fill: Color
    var line: Color = .clear
    var width: CGFloat = 1
    var dash: [CGFloat] = []
    @Environment(\.widgetRenderingMode) private var mode

    var body: some View {
        let full = mode == .fullColor
        shape.fill(full ? fill : Color.white.opacity(0.14))
            .overlay(shape.strokeBorder(full || line == .clear ? line : Color.white.opacity(0.35), style: StrokeStyle(lineWidth: width, dash: dash)))
    }
}

struct Icon: View {
    private static let symbols = ["star": "star.fill", "mic": "mic.fill", "offline": "icloud.slash"]
    let name: String
    var size: CGFloat = 15
    var color = "ink_muted"
    init(_ name: String, size: CGFloat = 15, color: String = "ink_muted") {
        self.name = name
        self.size = size
        self.color = color
    }
    var body: some View {
        Image(systemName: Self.symbols[name] ?? name).font(.system(size: size * 0.86, weight: .medium)).frame(width: size, height: size)
            .foregroundStyle(Color.kf(color)).accessibilityHidden(true)
    }
}

/// A garden picture by its key ("wisteria_p80"), in its own colours on a tinted Home Screen too.
struct Art: View {
    let name: String
    let height: CGFloat
    init(_ name: String, _ height: CGFloat) {
        self.name = name
        self.height = height
    }
    var body: some View {
        picture.scaledToFit().frame(height: height).accessibilityHidden(true)
    }
    @ViewBuilder private var picture: some View {
        let image = Image("kfw_" + name).resizable()
        if #available(iOS 18, *) { image.widgetAccentedRenderingMode(.fullColor) } else { image }
    }
}

// ── taps ──

/// Something that opens the app at a route. Small and Lock Screen widgets take no links, only buttons.
struct Open<Content: View>: View {
    let path: String
    @ViewBuilder let content: Content
    @Environment(\.widgetFamily) private var family
    init(_ path: String, @ViewBuilder content: () -> Content) {
        self.path = path
        self.content = content()
    }
    var body: some View {
        if family == .systemMedium || family == .systemLarge, let url = URL.kf(path) {
            Link(destination: url) { content }
        } else {
            Button(intent: OpenIntent(path)) { content }.buttonStyle(.plain)
        }
    }
}

extension URL {
    static func kf(_ path: String) -> URL? { URL(string: "kfwidget://open" + path) }
}

/// The checkbox: a real toggle, so it ticks at once. A done one stays done (the app can undo it).
struct Tick: View {
    let done: Bool
    var gold = false
    let type: String
    let id: String

    var body: some View {
        Toggle(isOn: done, intent: TickIntent(type, id)) { Text(done ? "Done" : gold ? "Tick the goal" : "Tick") }
            .toggleStyle(Style(gold: gold)).disabled(done || id.isEmpty)
    }

    private struct Style: ToggleStyle {
        let gold: Bool
        func makeBody(configuration: Configuration) -> some View {
            let on = configuration.isOn
            let ink = gold ? "gold" : on ? "check_fill" : "check_border"
            Pane(shape: RoundedRectangle(cornerRadius: 5), fill: .kf(on ? (gold ? "gold" : "check_fill") : "check_bg"), line: .kf(ink), width: 1.5)
                .frame(width: 20, height: 20)
                .overlay {
                    if on { Image(systemName: "checkmark").font(.system(size: 11, weight: .bold)).foregroundStyle(Color.kf("parchment")) }
                }
                .frame(width: 32, height: 32).contentShape(Rectangle())
                .accessibilityElement().accessibilityLabel(on ? "Done" : "Tick").accessibilityAddTraits(.isButton)
        }
    }
}

struct Pill: View {
    let text: String
    var main = true
    init(_ text: String, main: Bool = true) {
        self.text = text
        self.main = main
    }
    var body: some View {
        Label(text, .cap, size: 12.5, color: main ? "on_terra" : nil).fixedSize().padding(.horizontal, 13).frame(height: 30)
            .background(Pane(shape: Capsule(), fill: .kf(main ? "terra" : "bone"), line: main ? .clear : .kf("line_control")))
    }
}

/// A round button's face: terra (the main one) or bone.
struct Round: View {
    let icon: String
    let size: CGFloat
    var main = true
    init(_ icon: String, _ size: CGFloat, main: Bool = true) {
        self.icon = icon
        self.size = size
        self.main = main
    }
    var body: some View {
        Icon(icon, size: size * (main ? 0.5 : 0.47), color: main ? "on_terra" : "ink_muted").frame(width: size, height: size)
            .background(Pane(shape: Circle(), fill: .kf(main ? "terra" : "bone"), line: main ? .clear : .kf("line_control")))
    }
}

// ── the header, rows and blocks ──

/// The header: a line icon, the label, its quiet half, then what is on the right.
struct Head<Right: View>: View {
    var icon: String?
    let label: String
    var quiet = ""
    var color: String?
    var day: Day?
    @ViewBuilder var right: Right

    init(_ icon: String?, _ label: String, _ quiet: String = "", color: String? = nil, stale day: Day? = nil, @ViewBuilder right: () -> Right = { EmptyView() }) {
        self.icon = icon
        self.label = label
        self.quiet = quiet
        self.color = color
        self.day = day
        self.right = right()
    }

    var body: some View {
        HStack(spacing: 0) {
            if let icon { Icon(icon).padding(.trailing, 6) }
            Label(label, .cap, color: color).layoutPriority(1)
            if !quiet.isEmpty { Label("· " + quiet, .quiet).padding(.leading, 4) }
            Spacer(minLength: 6)
            if let day, day.stale {
                Icon("offline", size: 13, color: "offline").padding(.trailing, 4)
                Label(day.hm(day.j.ms("at")), .meta, color: "offline").fixedSize().padding(.trailing, 6)
            }
            right
        }
        .frame(minHeight: 26)
    }
}

/// The terra + in a header: capture.
struct AddButton: View {
    var body: some View {
        Open("/today?kfAction=capture") { Round("plus", 28) }.accessibilityLabel("Add a task")
    }
}

/// A live countdown to `t` between two words ("in 19:42", "1:23:05 left").
struct Countdown: View {
    var before = ""
    let to: Int64
    let now: Int64
    var after = ""
    var body: some View {
        if to > now {
            (Text(before) + Text(timerInterval: Day.date(now)...Day.date(to), countsDown: true) + Text(after))
                .font(.system(size: 12)).monospacedDigit().foregroundStyle(Color.kf("ink_muted"))
                .multilineTextAlignment(.trailing).lineLimit(1).frame(width: to - now >= 3_600_000 ? 84 : 66, alignment: .trailing)
        }
    }
}

struct Hairline: View {
    var body: some View { Color.kf("line_card").frame(height: 1) }
}

/// A row to tick, with its length or time on the right.
struct TaskRow: View {
    let item: JSON
    var meta = ""
    var body: some View {
        let done = item.bool("done")
        HStack(spacing: 0) {
            Tick(done: done, type: "task", id: item.str("id")).padding(.leading, -6)
            Open(Day.open(task: item.str("id"))) {
                HStack(spacing: 8) {
                    Text(item.str("title")).strikethrough(done).font(.system(size: 13.5)).foregroundStyle(Color.kf(done ? "ink_faint" : "ink")).lineLimit(1)
                    Spacer(minLength: 0)
                    if !meta.isEmpty { Label(meta, .meta).fixedSize() }
                }
                .contentShape(Rectangle())
            }
            .padding(.leading, 2)
        }
        .frame(height: 32)
    }
}

/// Rows with a hairline between them.
struct Rows: View {
    let items: [JSON]
    var meta: (JSON) -> String = { _ in "" }
    var body: some View {
        VStack(spacing: 0) {
            ForEach(Array(items.enumerated()), id: \.offset) { i, item in
                if i > 0 { Hairline() }
                TaskRow(item: item, meta: meta(item))
            }
        }
    }
}

/// How many rows of `row` fit in `height` after `used`.
func fit(_ height: CGFloat, _ used: CGFloat, _ row: CGFloat) -> Int { max(0, Int((height - used) / row)) }

/// A palette C block's pane, the goal's with its gold rule.
struct BlockPane: View {
    let swatch: String
    var goal = false
    var dashed = false
    var body: some View {
        Pane(shape: RoundedRectangle(cornerRadius: 10), fill: .kf("blk_\(swatch)_fill"), line: .kf(dashed ? "blk_\(swatch)" : "blk_\(swatch)_edge"), dash: dashed ? [4, 3] : [])
            .overlay(alignment: .leading) { if goal { Color.kf("gold").frame(width: 3) } }
            .clipShape(RoundedRectangle(cornerRadius: 10))
    }
}

/// The check square of a task's block.
struct BlockSquare: View {
    let swatch: String
    var size: CGFloat = 12
    var body: some View { RoundedRectangle(cornerRadius: 4).strokeBorder(Color.kf("blk_\(swatch)_ink"), lineWidth: 2).frame(width: size, height: size) }
}

/// A block as a row: `label` (Next, Then) first, its start, the title; `live`: a countdown to its start.
struct BlockRow: View {
    let day: Day
    let block: JSON
    var label: String?
    var live = false
    var body: some View {
        let sw = Day.swatch(block), goal = block.bool("goal"), past = block.ms("end") <= day.now
        Open(day.open(block: block)) {
            HStack(spacing: 0) {
                if let label { Label(label, .cap, size: 12.5).fixedSize().padding(.trailing, 6) }
                Label(day.hmc(block.ms("start")), .time, color: "blk_\(sw)_ink").fixedSize().padding(.trailing, 7)
                if !block.str("taskId").isEmpty { BlockSquare(swatch: sw).padding(.trailing, 6) }
                if goal { Label("✶", .title, size: 12.5, color: "gold").padding(.trailing, 3) }
                Text(block.str("title")).strikethrough(past || block.bool("done")).font(.system(size: 12.5)).foregroundStyle(Color.kf("ink")).lineLimit(1)
                Spacer(minLength: 0)
                if live { Countdown(before: "in ", to: block.ms("start"), now: day.now).padding(.leading, 6) }
            }
            .padding(.horizontal, 9).frame(height: 30).background(BlockPane(swatch: sw, goal: goal)).opacity(past ? 0.62 : 1)
        }
        .padding(.top, 5)
    }
}

/// The body's padding (KfW.Body).
extension View {
    func card(stale: Bool = false) -> some View {
        padding(.horizontal, 13).padding(.vertical, 12).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading).opacity(stale ? 0.8 : 1)
    }
}

// ── states ──

/// The shared state face: a label, the art, a line (hand or plain), and a foot or one button.
struct StateFace: View {
    var cap = ""
    var capColor: String?
    let art: String
    var artHeight: CGFloat = 56
    var hand = ""
    var line = ""
    var foot = ""
    var button = ""
    var middle = false
    var path = "/today"
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if !cap.isEmpty { Label(cap, .cap, color: capColor) }
            VStack(spacing: 6) {
                Art("art_" + art, artHeight)
                if !hand.isEmpty { Text(hand).font(.hand(22)).foregroundStyle(Color.kf("ink_hand")).lineLimit(1).minimumScaleFactor(0.8) }
                if !line.isEmpty { Text(line).font(.system(size: 13)).foregroundStyle(Color.kf("ink_muted")).multilineTextAlignment(.center).lineLimit(2) }
                if middle { Open(path) { Pill(button) } }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            if !foot.isEmpty { Label(foot, .meta) }
            if !button.isEmpty, !middle { Open(path) { Pill(button) } }
        }
        .card().widgetURL(.kf(path))
    }
}

struct SignedOut: View {
    var body: some View { StateFace(art: "seal_intact", artHeight: 48, line: "Sign in to see your day", button: "Open Kai’s Flow", middle: true) }
}

/// Before the app has written anything; or the app was signed without the folder it shares with its widgets.
struct Waiting: View {
    var body: some View {
        StateFace(cap: "Kai’s Flow", art: "clover_seedling", line: Store.folder == nil ? "Can’t reach the app’s data" : "Open the app once to start")
    }
}
