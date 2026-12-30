import SwiftUI
import WidgetKit

/// W14 Agenda (medium) and W15 Agenda + week (large): the calendar's own column from half an hour before now.
struct AgendaFace: View {
    let day: Day
    let large: Bool

    var body: some View {
        let ahead = day.blocks.filter { $0.ms("end") > day.now }
        VStack(alignment: .leading, spacing: 0) {
            if large {
                Head("calendar", day.fmt("EEEE, MMM d", day.now), stale: day) { AddButton() }
                HStack(spacing: 0) { ForEach(day.week, id: \.self) { cell($0) } }.padding(.top, 6)
            } else {
                Head("calendar", "Today", summary(ahead), stale: day) { AddButton() }
            }
            Column(day: day, hour: large ? 30 : 34).padding(.top, 6)
                .overlay(alignment: .bottom) {
                    if ahead.isEmpty {
                        Label(day.blocks.isEmpty ? "Nothing on the calendar today." : "Nothing more today.", .meta, size: 13)
                            .padding(.horizontal, 6).background(Color.kf("parchment"))
                    }
                }
        }
        .card(stale: day.stale).widgetURL(.kf("/calendar"))
    }

    /// "4 left · 2 free hours": free time until 9 PM.
    private func summary(_ ahead: [JSON]) -> String {
        let busy = ahead.reduce(0) { $0 + Int(($1.ms("end") - max(day.now, $1.ms("start"))) / 60_000) }
        let free = max(0, 21 * 60 - day.minutes(day.now)) - busy
        return [ahead.isEmpty ? "" : "\(ahead.count) left", free >= 60 ? "\(free / 60) free hour\(free >= 120 ? "s" : "")" : ""].filter { !$0.isEmpty }.joined(separator: " · ")
    }

    private func cell(_ t: Int64) -> some View {
        let today = day.day(t) == day.day(day.now)
        return Open("/calendar?date=" + day.day(t)) {
            Label(day.fmt("EEEEE d", t), .meta, color: today ? "lavender_text" : nil).fixedSize().padding(.horizontal, 7).padding(.vertical, 2)
                .background { if today { Pane(shape: RoundedRectangle(cornerRadius: 12), fill: .kf("block_lavender")) } }
                .frame(maxWidth: .infinity)
        }
    }
}

/// Hour lines, blocks placed by their times, the now line (Timeline.java), clipped to the room there is.
struct Column: View {
    let day: Day
    let hour: CGFloat
    private let gutter: CGFloat = 38

    var body: some View {
        let from = max(0, (day.minutes(day.now) - 30) / 30 * 30)
        let zero = day.midnight(day.now)
        let y: (Int64) -> CGFloat = { (CGFloat($0 - zero) / 60_000 - CGFloat(from)) * hour / 60 }
        Color.clear.overlay(alignment: .topLeading) {
            ZStack(alignment: .topLeading) {
                ForEach(((from + 59) / 60)...24, id: \.self) { h in
                    HStack(spacing: 0) {
                        Label(h < 24 ? day.hourLabel(day.today(at: h)) : "", .time, size: 10).padding(.trailing, 6).frame(width: gutter, alignment: .trailing)
                        Hairline()
                    }
                    .frame(height: 14).offset(y: CGFloat(h * 60 - from) * hour / 60 - 7)
                }
                ForEach(Array(day.blocks.enumerated()), id: \.offset) { _, b in
                    let top = max(0, y(b.ms("start"))), end = min(y(day.midnight(day.now, plus: 1)), y(b.ms("end")))
                    if end > top { block(b, height: max(18, end - top - 3)).offset(y: top + 1) }
                }
                HStack(spacing: 0) {
                    Circle().fill(Color.kf("lavender")).frame(width: 10, height: 10)
                    Color.kf("lavender").frame(height: 2)
                }
                .padding(.leading, gutter - 1).offset(y: y(day.now) - 5)
            }
        }
        .clipped()
    }

    private func block(_ b: JSON, height: CGFloat) -> some View {
        let sw = Day.swatch(b)
        return Open(day.open(block: b)) {
            VStack(alignment: .leading, spacing: 1) {
                HStack(alignment: .top, spacing: 0) {
                    if !b.str("taskId").isEmpty { BlockSquare(swatch: sw, size: 11).padding(.trailing, 5).padding(.top, 2) }
                    if b.bool("goal") { Label("✶", .title, size: 12, color: "gold").padding(.trailing, 3) }
                    Text(b.str("title")).strikethrough(b.bool("done")).font(.system(size: 12)).foregroundStyle(Color.kf("ink")).lineLimit(1)
                }
                if height >= 32 { Label(day.range(b.ms("start"), b.ms("end")), .time, size: 10.5, color: "blk_\(sw)_ink") }
            }
            .padding(.horizontal, 8).padding(.top, height < 22 ? 1 : 3).frame(maxWidth: .infinity, alignment: .leading)
            .frame(height: height, alignment: .top).background(BlockPane(swatch: sw, goal: b.bool("goal"))).clipped()
        }
        .padding(.leading, gutter + 4).padding(.trailing, 4).opacity(b.ms("end") <= day.now ? 0.62 : 1)
    }
}
