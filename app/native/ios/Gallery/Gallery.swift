import CoreText
import SwiftUI
import WidgetKit

/// Draws every widget at an iPhone 16 Plus's sizes from the made-up day, by day and night, to PNGs in Documents
/// (the Android twin is debug/…/WidgetGallery.java). Simulator only.
@main
struct Gallery: App {
    @UIApplicationDelegateAdaptor(Drawer.self) private var drawer
    var body: some Scene { WindowGroup { Color.gray } }
}

struct Shot {
    let name: String
    let kind: String
    let family: WidgetFamily
    let snap: JSON?
    let now: Int64
}

final class Drawer: NSObject, UIApplicationDelegate {
    static let sizes: [WidgetFamily: CGSize] = [
        .systemSmall: CGSize(width: 170, height: 170), .systemMedium: CGSize(width: 364, height: 170), .systemLarge: CGSize(width: 364, height: 382),
        .accessoryCircular: CGSize(width: 76, height: 76), .accessoryRectangular: CGSize(width: 172, height: 76), .accessoryInline: CGSize(width: 257, height: 26),
    ]

    func application(_ app: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        CTFontManagerRegisterFontsForURL(Bundle.main.url(forResource: "Caveat", withExtension: "ttf")! as CFURL, .process, nil)
        Task { @MainActor in
            try? await Task.sleep(for: .seconds(1))
            var count = 0
            for shot in Self.shots {
                for night in [false, true] { count += await Self.draw(shot, night: night) ? 1 : 0 }
            }
            try? "\(count) of \(Self.shots.count * 2)".write(to: Self.folder.appendingPathComponent("done.txt"), atomically: true, encoding: .utf8)
        }
        return true
    }

    static let folder = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]

    /// Every kind at every size at 10:40, then the faces a day can also have.
    static var shots: [Shot] {
        let now = Sample.at(10, 40)
        let day = Sample.today(now: now)
        var out = Kind.all.flatMap { k in k.families.map { Shot(name: "\(k.id)-\($0)", kind: k.id, family: $0, snap: day, now: now) } }
        func more(_ name: String, _ kind: String, _ family: WidgetFamily, at t: Int64? = nil, _ change: (inout JSON) -> Void = { _ in }) {
            guard Kind.all.contains(where: { $0.id == kind }) else { return }
            var s = day
            if let t { s["at"] = t - 60_000 }
            change(&s)
            out.append(Shot(name: "state-\(name)", kind: kind, family: family, snap: s, now: t ?? now))
        }
        more("signed-out", "agenda", .systemMedium) { $0 = ["v": 1, "signedIn": false] }
        more("empty-day", "agenda", .systemMedium) { $0["blocks"] = [JSON]() }
        more("offline", "agenda", .systemMedium) { $0["offline"] = true }
        out.append(Shot(name: "state-first", kind: "agenda", family: .systemMedium, snap: nil, now: now))
        return out
    }

    @MainActor
    static func draw(_ shot: Shot, night: Bool) async -> Bool {
        guard let size = sizes[shot.family], let scene = UIApplication.shared.connectedScenes.first as? UIWindowScene else { return false }
        let lock = [.accessoryCircular, .accessoryRectangular, .accessoryInline].contains(shot.family)
        let view = Face(kind: shot.kind, family: shot.family, snap: shot.snap, now: shot.now)
            .frame(width: size.width, height: size.height)
            .background { if lock { Color(red: 0.2, green: 0.24, blue: 0.32) } else { Face.paper(shot.kind, shot.family) } }
            .containerShape(RoundedRectangle(cornerRadius: lock ? 0 : 26, style: .continuous))
            .clipShape(RoundedRectangle(cornerRadius: lock ? 0 : 26, style: .continuous))
            .environment(\.colorScheme, night || lock ? .dark : .light)
            .ignoresSafeArea()
        let host = UIHostingController(rootView: view)
        host.view.backgroundColor = .clear
        let window = UIWindow(windowScene: scene)
        window.frame = CGRect(origin: .zero, size: size)
        window.overrideUserInterfaceStyle = night || lock ? .dark : .light
        window.rootViewController = host
        window.isHidden = false
        host.view.frame = window.bounds
        host.view.layoutIfNeeded()
        try? await Task.sleep(for: .milliseconds(120))
        let format = UIGraphicsImageRendererFormat()
        format.scale = 3
        format.opaque = false
        let png = UIGraphicsImageRenderer(size: size, format: format).pngData { _ in host.view.drawHierarchy(in: host.view.bounds, afterScreenUpdates: true) }
        window.isHidden = true
        return (try? png.write(to: folder.appendingPathComponent("\(shot.name)-\(night ? "night" : "day").png"))) != nil
    }
}
