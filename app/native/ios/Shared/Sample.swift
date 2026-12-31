#if DEBUG
import Foundation

/// A made-up day for the simulator's pictures and checks, never in the IPA. Times are today's.
enum Sample {
    static let zone = TimeZone(identifier: "Africa/Cairo")!

    static func at(_ h: Int, _ m: Int = 0, day: Int = 0) -> Int64 {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = zone
        let d = cal.date(byAdding: .day, value: day, to: cal.startOfDay(for: Date()))!
        return Int64(cal.date(bySettingHour: h, minute: m, second: 0, of: d)!.timeIntervalSince1970 * 1000)
    }

    private static func item(_ id: String, _ title: String, _ a: Int64, _ b: Int64, _ done: Bool = false) -> JSON {
        ["id": id, "title": title, "start": a, "end": b, "done": done]
    }

    private static func block(_ id: String, _ task: String, _ title: String, _ a: Int64, _ b: Int64, _ color: String, goal: Bool = false) -> JSON {
        ["id": id, "taskId": task, "title": title, "start": a, "end": b, "color": color, "goal": goal, "done": false]
    }

    static func day(_ offset: Int) -> String {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = zone
        f.dateFormat = "yyyy-MM-dd"
        return f.string(from: Date(timeIntervalSince1970: Double(at(12, day: offset)) / 1000))
    }

    /// The day as the app would have written it at `now`.
    static func today(now: Int64 = Int64(Date().timeIntervalSince1970 * 1000)) -> JSON {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = zone
        let back = (cal.component(.weekday, from: Date()) + 5) % 7
        let counts = [2, 5, 3, 1, 0, 2, 0]
        let seg: (String, Int, String) -> JSON = { ["kind": $0, "min": $1, "state": $2] }
        var s: JSON = [
            "v": 1, "at": now - 60_000, "signedIn": true, "offline": false, "zone": "Africa/Cairo", "day": day(0), "dayN": 83, "hour24": false,
            "goal": item("g1", "Write the garden report introduction", at(13, 30), at(15, 30)),
            "picks": [item("p1", "Sketch three poster ideas", at(16), at(17, 30)), item("p2", "Reply to the print shop", at(18), at(18, 20))],
            "tasks": [item("t1", "Sort the photo folder", 0, 0), item("t2", "Pay the internet bill", at(18, 30), 0), item("t3", "Water the basil", 0, 0, true)],
            "alsoOpen": 6, "plannedMin": 230, "finishAt": at(22, 15),
            "progress": ["done": 1, "total": 8],
            "blocks": [
                block("b0", "", "Morning walk", at(8, 30), at(9, 30), "rust"),
                block("b1", "", "Drawing class", at(11), at(12, 30), "rose"),
                block("b2", "", "Library desk", at(12), at(12, 40), "cornflower"),
                block("b3", "g1", "Write the garden report introduction", at(13, 30), at(15, 30), "iris", goal: true),
                block("b4", "", "Coffee with a friend", at(15), at(15, 40), "clay"),
                block("b5", "", "Gym", at(17), at(18, 15), "fern"),
                block("b6", "", "Study group", at(19), at(20), "lagoon"),
            ],
            "week": (0..<14).map { ["day": day($0 - back), "n": counts[$0 % 7]] as JSON },
            "countdown": ["title": "Exhibition", "at": at(9, day: 11), "route": "/calendar"] as JSON,
            "routines": [
                ["id": "r1", "title": "Glass of water", "done": true, "week": [2, 2, 1, 2, 2, 2, 2]] as JSON,
                ["id": "r2", "title": "Stretch", "done": false, "week": [2, 0, 1, 2, 2, 0, 0]] as JSON,
                ["id": "r3", "title": "Read 10 pages", "done": false, "week": [2, 1, 2, 2, 0, 2, 0]] as JSON,
            ],
            "bestStreak": 12, "inbox": 3,
            "streak": ["id": "r2", "title": "Stretch", "days": 12, "goal": 30] as JSON,
            "overdue": ["count": 2, "oldestDays": 3, "titles": ["Return the library books", "Back up the laptop"]] as JSON,
            "slipping": [["title": "Garden club", "days": 11], ["title": "Guitar practice", "days": 6], ["title": "Language course", "days": 5]] as [JSON],
            "ritual": ["phase": "plan"] as JSON,
            "journal": ["line": NSNull()] as JSON,
            "memory": ["text": "Start the notes with the questions, not the answers.", "when": "3 Sep", "source": "Journal · a month ago", "route": "/journal"] as JSON,
            "specimen": ["title": "A week of mornings", "date": "Oct 3", "art": "wisteria_p80"] as JSON,
            "season": ["name": "Winter", "weather": NSNull(), "art": "clover_seedling"] as JSON,
        ]
        s["focus"] = [
            "state": "running", "mode": "focus", "endsAt": now + 667_000, "breakEndsAt": 0, "left": 667, "roundMin": 25, "round": 3, "rounds": 4, "color": "rose",
            "taskId": "g1", "title": "Write the garden report introduction",
            "segments": [seg("focus", 25, "kept"), seg("break", 5, "kept"), seg("focus", 25, "kept"), seg("break", 5, "kept"), seg("focus", 25, "now"), seg("break", 5, "todo"), seg("focus", 25, "todo")],
        ] as JSON
        s["partner"] = [
            "name": "Sara", "color": "rose", "level": "details", "at": now - 60_000, "paused": false, "pausedUntil": 0,
            "blocks": [["title": "In class", "start": at(10), "end": at(12)], ["title": "Study group", "start": at(18), "end": at(19)]] as [JSON],
            "goal": ["title": "Finish the summary", "done": false] as JSON,
            "top": ["done": 1, "total": 3] as JSON,
            "status": ["words": "In class", "until": at(12)] as JSON,
            "free": ["start": at(20), "end": at(22)] as JSON,
        ] as JSON
        return s
    }
}
#endif
