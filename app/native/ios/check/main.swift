import Foundation

let now = Date(timeIntervalSince1970: 10_000)
func at(_ seconds: Double) -> Date { now.addingTimeInterval(seconds) }
extension Round {
    func pressed(_ order: Order, _ seconds: Double) -> Round { apply(order, seq: seq, at: at(seconds)).round! }
}

let second = RoundTask(id: "b", title: "Second", of: 1)
let first = Round.start(task: RoundTask(id: "a", title: "First", of: 3), queue: [second], focusMin: 3, shortMin: 1, longMin: 2,
                        longEvery: 2, at: now, seq: 1, names: true)
precondition(first.phase == .focus && first.n == 1 && first.full == 180 && first.endsAt == at(180) && first.displayTitle == "First")
precondition(first.settled(at: at(179)).round == first && first.pressed(.startBreak, 179) == first)

// Pause and resume; an old press changes nothing.
let paused = first.pressed(.pause, 20)
precondition(paused.phase == .paused && paused.seq == 2 && paused.left == 160 && paused.endsAt == nil)
precondition(paused.apply(.resume, seq: 1, at: at(25)).round == paused)
let resumed = paused.pressed(.resume, 30)
precondition(resumed.phase == .focus && resumed.seq == 3 && resumed.endsAt == at(190) && resumed.startedAt == now)

// Run out: over, logged once with its whole length.
let (over, ran) = resumed.settled(at: at(190))
precondition(over.phase == .over && over.seq == 3 && ran == [Stretch(taskId: "a", startedAt: now, min: 3, early: false)])
precondition(over.settled(at: at(400)).stretches.isEmpty && over.apply(.done, seq: 3, at: at(191)).stretches.isEmpty)
let late = resumed.apply(.startBreak, seq: 3, at: at(200)) // the press finds it run out: both happen
precondition(late.round?.phase == .rest && late.stretches == ran)
precondition(resumed.apply(.pause, seq: 3, at: at(200)).round == over)

// Five more minutes: its own stretch, same round.
let more = over.pressed(.more, 200)
precondition(more.phase == .focus && more.n == 1 && more.full == 300 && more.startedAt == at(200))
precondition(more.settled(at: at(500)).stretches == [Stretch(taskId: "a", startedAt: at(200), min: 5, early: false)])

// Breaks: short, then long; nothing starts by itself.
let rest = over.pressed(.startBreak, 200)
precondition(rest.phase == .rest && rest.full == 60 && rest.endsAt == at(260))
let restOver = rest.settled(at: at(260)).round
precondition(restOver.phase == .restOver && restOver.settled(at: at(9_000)).round == restOver && rest.settled(at: at(260)).stretches.isEmpty)
let two = restOver.pressed(.startRound, 300)
precondition(two.phase == .focus && two.n == 2 && two.cycle == 2 && two.endsAt == at(480) && rest.pressed(.skip, 210).n == 2)
let long = two.settled(at: at(480)).round.pressed(.startBreak, 480)
precondition(long.full == 120 && long.pressed(.skip, 490).cycle == 1)

// The last round: over as any other, no break after it, ticked only by Done.
let last = long.pressed(.skip, 490).settled(at: at(670)).round
precondition(last.n == 3 && last.last && last.phase == .over && last.pressed(.startBreak, 680) == last)
let done = last.pressed(.done, 680)
precondition(done.phase == .finished && done.ticked && done.pressed(.done, 681) == done)

// Done early: the minutes really focused, pauses left out, rounded up.
precondition(first.apply(.done, seq: 1, at: at(61)).stretches == [Stretch(taskId: "a", startedAt: now, min: 2, early: true)])
precondition(paused.apply(.done, seq: 2, at: at(900)).stretches == [Stretch(taskId: "a", startedAt: now, min: 1, early: true)])

// The next task, then nothing left.
let next = done.pressed(.startNext, 700)
precondition(next.taskId == "b" && next.n == 1 && next.of == 1 && next.queue.isEmpty && next.phase == .focus && !next.ticked && next.id == first.id)
let end = next.pressed(.done, 710)
precondition(end.pressed(.startNext, 711) == end && end.apply(.finish, seq: end.seq, at: at(712)).round == nil)

// No task: nothing to tick. Names off, long names and the bar.
let plain = Round.start(task: nil, queue: [second], focusMin: 25, shortMin: 5, longMin: 20, longEvery: 4, at: now, seq: 1)
precondition(plain.displayTitle == "Focus" && plain.displayNext == "Next task" && !plain.pressed(.done, 5).ticked)
var big = Round.start(task: RoundTask(id: "x", title: String(repeating: "👨‍👩‍👧‍👦", count: 80), of: 40), queue: Array(repeating: second, count: 3),
                      focusMin: 25, shortMin: 5, longMin: 20, longEvery: 4, at: now, seq: 1, names: true)
big.n = 20
precondition(big.segments.count == 9 && big.segments.filter { $0.state == "now" }.count == 1)
precondition(first.segments.map(\.minutes) == [3, 1, 3, 2, 3])
let shown = big.activityView
precondition(shown.taskId.isEmpty && !shown.title.isEmpty && (try! JSONEncoder().encode(shown)).count < 2_000)
precondition(done.activityView.queue.count == 1 && end.activityView.queue.isEmpty)
print("round rules hold")
