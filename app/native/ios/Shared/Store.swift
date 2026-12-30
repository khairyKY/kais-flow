import Foundation

typealias JSON = [String: Any]

/// What the app and the widgets share: the day's snapshot (src/features/widgets/snapshot.ts), the ticks
/// made on a widget that the app hasn't applied yet, and a route a widget button asked the app to open.
/// The Android twin is widgets/Snap.java: same JSON, same ops, same folding of queued ticks.
enum Store {
    private static let declared = "group.com.kaisflow.garden"

    /// SideStore re-signs with a renamed group (`<declared>.<team id>`), so the real name is read from the
    /// profile it puts in every bundle. No profile (the simulator): the declared name.
    static let group: String = {
        guard let url = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision"),
              let data = try? Data(contentsOf: url),
              let from = data.range(of: Data("<?xml".utf8)),
              let to = data.range(of: Data("</plist>".utf8), in: from.lowerBound..<data.endIndex),
              let plist = try? PropertyListSerialization.propertyList(from: Data(data[from.lowerBound..<to.upperBound]), format: nil) as? JSON,
              let groups = plist.obj("Entitlements")?["com.apple.security.application-groups"] as? [String]
        else { return declared }
        return groups.first { $0 == declared || $0.hasPrefix(declared + ".") } ?? declared
    }()

    /// nil when the app was signed without the App Group: the widgets then say so.
    static let folder: URL? = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)

    /// One reader or writer at a time, across the app and the widgets.
    private static func locked<T>(_ work: (URL) -> T) -> T? {
        guard let folder else { return nil }
        let fd = open(folder.appendingPathComponent("lock").path, O_CREAT | O_RDWR, 0o600)
        guard fd >= 0 else { return nil }
        defer { close(fd) }
        guard flock(fd, LOCK_EX) == 0 else { return nil }
        defer { flock(fd, LOCK_UN) }
        return work(folder)
    }

    private static func read(_ url: URL) -> Any? {
        (try? Data(contentsOf: url)).flatMap { try? JSONSerialization.jsonObject(with: $0) }
    }

    private static func write(_ value: Any, _ url: URL) {
        guard let data = try? JSONSerialization.data(withJSONObject: value) else { return }
        try? data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    private static func snapFile(_ f: URL) -> URL { f.appendingPathComponent("snap.json") }
    private static func queueFile(_ f: URL) -> URL { f.appendingPathComponent("queue.json") }
    private static func routeFile(_ f: URL) -> URL { f.appendingPathComponent("route.json") }

    static func snapshot() -> JSON? { locked { read(snapFile($0)) as? JSON } ?? nil }

    /// The app's write: ticks still queued are folded in before it is kept.
    static func save(_ json: String) {
        guard var snap = (try? JSONSerialization.jsonObject(with: Data(json.utf8))) as? JSON else { return }
        _ = locked { f in
            for op in read(queueFile(f)) as? [JSON] ?? [] { fold(&snap, op) }
            write(snap, snapFile(f))
        }
    }

    static func queue() -> [JSON] { locked { read(queueFile($0)) as? [JSON] ?? [] } ?? [] }

    /// The app has applied the first `n` ticks.
    static func drop(_ n: Int) {
        _ = locked { f in write(Array((read(queueFile(f)) as? [JSON] ?? []).dropFirst(n)), queueFile(f)) }
    }

    /// A tick on a widget: queued for the app, and drawn now.
    static func tick(_ type: String, _ id: String) {
        let op: JSON = ["t": type, "id": id, "at": Int64(Date().timeIntervalSince1970 * 1000)]
        _ = locked { f in
            write((read(queueFile(f)) as? [JSON] ?? []) + [op], queueFile(f))
            if var snap = read(snapFile(f)) as? JSON {
                fold(&snap, op)
                write(snap, snapFile(f))
            }
        }
    }

    static func setRoute(_ path: String) { _ = locked { write(["path": path], routeFile($0)) } }

    static func takeRoute() -> String? {
        (locked { f -> String? in
            let path = (read(routeFile(f)) as? JSON)?.str("path")
            try? FileManager.default.removeItem(at: routeFile(f))
            return path
        }) ?? nil
    }

    /// One queued op drawn into a snapshot: {t: task|routine|focus-stop|focus-done, id} (Snap.java apply).
    static func fold(_ s: inout JSON, _ op: JSON) {
        var type = op.str("t"), id = op.str("id")
        if type == "focus-stop" || type == "focus-done" {
            if var f = s.obj("focus") {
                if type == "focus-done", id.isEmpty || id == "round" { id = f.str("taskId") }
                f["state"] = "idle"
                f["endsAt"] = 0
                s["focus"] = f
            }
            if type == "focus-stop" || id.isEmpty || id == "round" { return }
            type = "task"
        }
        if type == "routine" {
            _ = done(&s, "routines", "id", id)
        } else if type == "task" {
            var flipped = false
            if var g = s.obj("goal"), g.str("id") == id, !id.isEmpty, !g.bool("done") {
                g["done"] = true
                s["goal"] = g
                flipped = true
            }
            for (list, key) in [("picks", "id"), ("tasks", "id"), ("blocks", "taskId")] where done(&s, list, key, id) { flipped = true }
            if flipped, var p = s.obj("progress") {
                p["done"] = min(p.int("total"), p.int("done") + 1)
                s["progress"] = p
            }
        }
    }

    private static func done(_ s: inout JSON, _ list: String, _ key: String, _ id: String) -> Bool {
        var any = false
        s[list] = s.arr(list).map { item -> JSON in
            guard !id.isEmpty, item.str(key) == id, !item.bool("done") else { return item }
            any = true
            return item.merging(["done": true]) { $1 }
        }
        return any
    }
}

/// Forgiving reads, as org.json's opt…: a missing or null key is empty, 0 or false.
extension Dictionary where Key == String, Value == Any {
    func str(_ k: String) -> String { self[k] as? String ?? "" }
    func int(_ k: String) -> Int { (self[k] as? NSNumber)?.intValue ?? 0 }
    func ms(_ k: String) -> Int64 { (self[k] as? NSNumber)?.int64Value ?? 0 }
    func bool(_ k: String) -> Bool { (self[k] as? NSNumber)?.boolValue ?? false }
    func obj(_ k: String) -> JSON? { self[k] as? JSON }
    func arr(_ k: String) -> [JSON] { self[k] as? [JSON] ?? [] }
}
